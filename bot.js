"use strict";

require("dotenv").config();

const express = require("express");
const fs = require("fs");
const path = require("path");
const nodemailer = require("nodemailer");
const qrcode = require("qrcode-terminal");
const { Client, LocalAuth, MessageMedia } = require("whatsapp-web.js");

// -----------------------------------------------------------------------------
// Configuration
// -----------------------------------------------------------------------------

const PORT = Number(process.env.PORT || 8080);
const SMTP_HOST = process.env.SMTP_HOST || "smtp.gmail.com";
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const SMTP_USER = process.env.SMTP_USER || "";
const SMTP_PASS = process.env.SMTP_PASS || "";
const SMTP_FROM = process.env.SMTP_FROM || SMTP_USER;
const DEMO_TO = process.env.DEMO_TO || "manish.sharma@kleeto.in";
const CAREER_TO = process.env.CAREER_TO || "meenu.pasi@kleeto.in";
const CAREER_CC = process.env.CAREER_CC || "manish.sharma@kleeto.in";

const CAREER_ALLOWED_MIME = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const CAREER_MAX_BYTES = 15 * 1024 * 1024;

let transporter = null;
function getTransporter() {
  if (!SMTP_USER || !SMTP_PASS) {
    throw new Error(
      "SMTP is not configured. Set SMTP_USER and SMTP_PASS in the environment.",
    );
  }

  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      family: 4,
      auth: {
        user: SMTP_USER,
        pass: SMTP_PASS,
      },
    });
  }

  return transporter;
}

async function sendEmail({ to, cc, subject, text, filePath, attachment }) {
  const mailOptions = {
    from: SMTP_FROM || SMTP_USER,
    to,
    subject,
    text,
    attachments: [],
  };

  if (cc) mailOptions.cc = cc;

  if (filePath) {
    const resolvedPath = path.isAbsolute(filePath)
      ? filePath
      : path.resolve(__dirname, filePath);

    const content = await fs.promises.readFile(resolvedPath);
    mailOptions.attachments.push({
      filename: path.basename(resolvedPath),
      content,
    });
  }

  if (attachment) {
    mailOptions.attachments.push(attachment);
  }

  await getTransporter().sendMail(mailOptions);
}

// -----------------------------------------------------------------------------
// WhatsApp client
// -----------------------------------------------------------------------------

const client = new Client({
  authStrategy: new LocalAuth({
    dataPath: process.env.WWEBJS_AUTH_PATH || ".wwebjs_auth",
  }),
  puppeteer: {
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-accelerated-2d-canvas",
      "--no-first-run",
      "--no-zygote",
      "--disable-gpu",
    ],
  },
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function serializedId(value) {
  if (!value) return null;
  if (typeof value === "string") return value;
  return value._serialized || value.$1 || null;
}

function messageFromId(message) {
  return (
    message?.from ||
    serializedId(message?._data?.from) ||
    serializedId(message?._data?.id?.remote) ||
    ""
  );
}

/**
 * Current WhatsApp Web builds can expose message IDs as `$1` instead of
 * `_serialized`. whatsapp-web.js 1.34.7 still contains code paths that assume
 * `_serialized`, so media downloads can fail even though message.hasMedia is true.
 *
 * Keep the normal public API first. Only if that fails do we use a small,
 * isolated browser-side compatibility path equivalent to the upstream fix.
 */
async function downloadMediaCompat(message, maxRetries = 2) {
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      const media = await message.downloadMedia();
      if (media?.data) return media;
    } catch (error) {
      console.warn(
        `⚠️ message.downloadMedia() attempt ${attempt}/${maxRetries} failed:`,
        error?.message || error,
      );
    }

    if (attempt < maxRetries) {
      try {
        await message.reload();
      } catch (_) {
        // Message may no longer be reloadable. The compatibility fallback below
        // can still succeed if the model remains in WhatsApp Web collections.
      }
      await sleep(900);
    }
  }

  const msgId =
    serializedId(message.id) ||
    serializedId(message._data?.id) ||
    null;

  if (!msgId || !client.pupPage) {
    console.error("❌ Media fallback cannot determine a message ID.");
    return null;
  }

  console.warn(`⚡ Using WhatsApp Web media compatibility fallback for ${msgId}`);

  try {
    const result = await client.pupPage.evaluate(async (messageId) => {
      try {
        const collections = window.require("WAWebCollections");
        let msg = collections?.Msg?.get?.(messageId) || null;

        if (!msg && collections?.Msg?.getMessagesById) {
          const fetched = await collections.Msg.getMessagesById([messageId]);
          msg = fetched?.messages?.[0] || null;
        }

        if (!msg) {
          return { ok: false, error: "MSG_NOT_FOUND" };
        }

        // Give WhatsApp one chance to resolve pending media before decrypting it.
        const stage = msg.mediaData?.mediaStage;
        if (
          stage &&
          stage !== "RESOLVED" &&
          stage !== "REUPLOADING" &&
          typeof msg.downloadMedia === "function"
        ) {
          try {
            await msg.downloadMedia({
              downloadEvenIfExpensive: true,
              rmrReason: 1,
            });
          } catch (_) {
            // Continue to DownloadManager; this call itself is known to be brittle.
          }
        }

        const downloadModule = window.require("WAWebDownloadManager");
        const manager = downloadModule?.downloadManager || downloadModule;
        if (!manager?.downloadAndMaybeDecrypt) {
          return { ok: false, error: "DOWNLOAD_MANAGER_NOT_FOUND" };
        }

        const directPath = msg.directPath || msg.mediaData?.directPath;
        const encFilehash = msg.encFilehash || msg.mediaData?.encFilehash;
        const filehash = msg.filehash || msg.mediaData?.filehash;
        const mediaKey = msg.mediaKey || msg.mediaData?.mediaKey;
        const mediaKeyTimestamp =
          msg.mediaKeyTimestamp || msg.mediaData?.mediaKeyTimestamp;

        if (!directPath || !mediaKey) {
          return {
            ok: false,
            error: "MEDIA_METADATA_INCOMPLETE",
            mediaStage: msg.mediaData?.mediaStage || null,
          };
        }

        const mockQpl = {
          addAnnotations() {
            return this;
          },
          addPoint() {
            return this;
          },
        };

        const decryptedMedia = await manager.downloadAndMaybeDecrypt({
          directPath,
          encFilehash,
          filehash,
          mediaKey,
          mediaKeyTimestamp,
          type: msg.type,
          signal: new AbortController().signal,
          downloadQpl: mockQpl,
        });

        if (!decryptedMedia) {
          return { ok: false, error: "EMPTY_DECRYPTED_MEDIA" };
        }

        let data;
        if (window.WWebJS?.arrayBufferToBase64Async) {
          data = await window.WWebJS.arrayBufferToBase64Async(decryptedMedia);
        } else {
          let arrayBuffer = decryptedMedia;
          if (decryptedMedia instanceof Blob) {
            arrayBuffer = await decryptedMedia.arrayBuffer();
          } else if (ArrayBuffer.isView(decryptedMedia)) {
            arrayBuffer = decryptedMedia.buffer.slice(
              decryptedMedia.byteOffset,
              decryptedMedia.byteOffset + decryptedMedia.byteLength,
            );
          }

          const bytes = new Uint8Array(arrayBuffer);
          let binary = "";
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
          }
          data = btoa(binary);
        }

        return {
          ok: true,
          data,
          mimetype:
            msg.mimetype || msg.mediaData?.mimetype || "application/octet-stream",
          filename: msg.filename || msg.caption || `attachment-${Date.now()}`,
          filesize: msg.size || null,
        };
      } catch (error) {
        return {
          ok: false,
          error: "BROWSER_FALLBACK_FAILED",
          message: error?.message || String(error),
        };
      }
    }, msgId);

    if (!result?.ok || !result?.data) {
      console.error("❌ Media compatibility fallback failed:", result);
      return null;
    }

    return new MessageMedia(
      result.mimetype,
      result.data,
      result.filename,
      result.filesize,
    );
  } catch (error) {
    console.error("❌ Media compatibility evaluation failed:", error);
    return null;
  }
}

// -----------------------------------------------------------------------------
// Identity / LID compatibility
// -----------------------------------------------------------------------------

const lidPhoneCache = new Map();

function normalizeIndianPhone(value) {
  let number = String(value || "")
    .replace(/@c\.us$/i, "")
    .replace(/@s\.whatsapp\.net$/i, "")
    .replace(/\D/g, "");

  if (number.length === 10) number = `91${number}`;
  return number;
}

async function resolveLidPhone(lid) {
  if (!lid || !lid.endsWith("@lid")) return null;
  if (lidPhoneCache.has(lid)) return lidPhoneCache.get(lid);

  let phoneId = null;

  // Public API first.
  if (typeof client.getContactLidAndPhone === "function") {
    try {
      const result = await client.getContactLidAndPhone([lid]);
      phoneId = result?.[0]?.pn || null;
    } catch (error) {
      console.warn("⚠️ getContactLidAndPhone failed:", error?.message || error);
    }
  }

  // Current WA Web compatibility: dual-read `_serialized` and `$1`.
  if (!phoneId && client.pupPage) {
    try {
      phoneId = await client.pupPage.evaluate(async (lidId) => {
        if (!window.WWebJS?.enforceLidAndPnRetrieval) return null;
        const { phone } = await window.WWebJS.enforceLidAndPnRetrieval(lidId);
        return phone?._serialized || phone?.$1 || null;
      }, lid);
    } catch (error) {
      console.warn("⚠️ LID browser fallback failed:", error?.message || error);
    }
  }

  const normalized = phoneId ? normalizeIndianPhone(phoneId) : null;
  if (normalized) lidPhoneCache.set(lid, normalized);
  return normalized;
}

async function resolveSender(message) {
  let contact = null;
  try {
    contact = await message.getContact();
  } catch (error) {
    console.warn("⚠️ message.getContact() failed:", error?.message || error);
  }

  const contactId = serializedId(contact?.id);
  const fromId = String(messageFromId(message));

  const stableStateKey =
    fromId || contactId || serializedId(message.id) || `unknown-${Date.now()}`;

  for (const candidate of [contactId, fromId]) {
    if (candidate && (candidate.endsWith("@c.us") || candidate.endsWith("@s.whatsapp.net"))) {
      const phone = normalizeIndianPhone(candidate);
      if (phone) return { phone, stateKey: stableStateKey };
    }
  }

  if (contact?.number) {
    const phone = normalizeIndianPhone(contact.number);
    if (phone) return { phone, stateKey: stableStateKey };
  }

  const lid = [contactId, fromId].find((value) => value?.endsWith("@lid"));
  if (lid) {
    const phone = await resolveLidPhone(lid);
    return { phone: phone || null, stateKey: stableStateKey };
  }

  return { phone: null, stateKey: stableStateKey };
}

// -----------------------------------------------------------------------------
// Bot data
// -----------------------------------------------------------------------------

const salesUsers = {
  "917870752287": { name: "Manish", email: "manish.sharma@kleeto.in" },
  "919818168433": { name: "Manisha", email: "manisha.gupta@kleeto.in" },
  "919599100283": { name: "Harsh", email: "harsh.pande@kleeto.in" },
  "919871655887": { name: "Hitesh", email: "hitesh.bhardwaj@kleeto.in" },
  "919810346580": { name: "Arun", email: "arun.rabra@kleeto.in" },
  "919910664127": { name: "Sunil", email: "sunil.mahajan@kleeto.in" },
  "918851687441": { name: "Pankaj", email: "pankaj.mishra@kleeto.in" },
  "919811202742": { name: "Rajeev", email: "rajeev.jamwal@kleeto.in" },
  "916005949576": { name: "Nero", email: "rgtheking01@gmail.com" },
  "917015709924": { name: "Govind", email: "govind.bhardwaj@kleeto.in" },
  "917891420139": { name: "Prakash", email: "prakash.sharma@kleeto.in" },
  "919910028249": { name: "Naresh", email: "naresh.chand1@kleeto.in" },
};

const pptFiles = {
  "1": { path: "files/ppt/hr.pdf", title: "KLEETO - HR" },
  "2": { path: "files/ppt/finance.pptx", title: "FINANCE & OTHERS" },
  "3": { path: "files/ppt/digital-signature.pptx", title: "DIGITAL SIGNATURE" },
  "4": { path: "files/ppt/offboarding.pptx", title: "Off Boarding 2020" },
  "5": { path: "files/ppt/onboarding.pptx", title: "Onboarding 2020" },
  "6": { path: "files/ppt/corporate.pptx", title: "Corporate Presentation" },
  "7": { path: "files/ppt/icebreaker.pptx", title: "Ice breaker PPT" },
  "8": { path: "files/ppt/operations.pptx", title: "OPERATIONS HR PROCESS" },
  "9": { path: "files/ppt/doc-generation.pptx", title: "Document Generation" },
  "10": { path: "files/ppt/usp.pptx", title: "Kleeto USP" },
  "11": { path: "files/ppt/Invoice processing.pptx", title: "Invoice Processing" },
  "12": { path: "files/ppt/XYZ_Finance_Process.pptx", title: "XYZ Finance Process" },
  "13": { path: "files/ppt/Kleeto_Operations_5_Slide_Deck.pptx", title: "Kleeto Operations" },
  "14": { path: "files/ppt/Kleeto_Finance_Function_Deck (1).pptx", title: "Kleeto Finance Functions" },
  "15": { path: "files/ppt/Kleeto_Legal_Deck_ (1).pptx", title: "Kleeto Legal Deck" },
  "16": { path: "files/ppt/Kleeto Cost_Benefit_Analysis (1).pdf", title: "Cost Benefit Analysis" },
};

const docFiles = {
  "1": { path: "files/doc/SECURITY-Digital platform details.docx", title: "Digi Sign FAQ" },
  "2": { path: "files/doc/Aadhaar eSign FAQs.doc", title: "Aadhaar eSign FAQs" },
  "3": { path: "files/doc/XYZ finance process flow - Existing & proposed.pptx", title: "XYZ finance process flow" },
  "4": { path: "files/doc/Sample Documents checklist with mandatory docs.xlsx", title: "Sample Documents checklist" },
  "5": { path: "files/doc/Pre-SOP-Questionnaire-HR New.xlsx", title: "Pre-SOP-Questionnaire-HR" },
  "6": { path: "files/doc/Master Data Format.xlsx", title: "SOP Master Data Format" },
  "7": { path: "files/doc/LINKEDIN Messages for connections and follow ups.doc", title: "LINKEDIN Messages" },
  "8": { path: "files/doc/Short Email Templates.doc", title: "Email Templates" },
  "9": { path: "files/doc/Kleeto PRICING Emails.doc", title: "Kleeto PRICING Emails" },
  "10": { path: "files/doc/Introductory Emails for Clients.doc", title: "Introductory Emails" },
  "11": { path: "files/doc/Kleeto Finance playbook.pdf", title: "Finance Playbook" },
  "12": { path: "files/doc/Kleeto Legal Procurement Playbook.pdf", title: "Legal Procurement Playbook" },
  "13": { path: "files/doc/Kleeto Operations Playbook.pdf", title: "Operations Playbook" },
  "14": { path: "files/doc/Benetton_Kleeto_Case_Study 0.1.pdf", title: "Benetton Case Study" },
  "15": { path: "files/doc/Kleeto_HFFC_Case_Study (1).pdf", title: "HFFC Case Study" },
};

const demoVideos = [
  ["Kleeto Introduction", "https://www.youtube.com/watch?v=UiXgWD5i0NI"],
  ["Document Management System Overview", "https://www.youtube.com/watch?v=kT2Nkq0wSUE"],
  ["Digital Signature Process (e-Hastakshar)", "https://www.youtube.com/watch?v=UjNl0Do_dyM"],
  ["Aadhaar eSign Explained", "https://www.youtube.com/watch?v=viOD5JX3FfQ"],
  ["Integration with Other Solution", "https://www.youtube.com/watch?v=Ye_ptHaepaE"],
  ["E-nomination", "https://www.youtube.com/watch?v=RIPalrgg3js"],
  ["Paperless HR Process", "https://www.youtube.com/watch?v=f3MvrkozJO0"],
  ["Multi layer Protection Kleeto", "https://www.youtube.com/watch?v=gAok1QoqvfE"],
  ["Employee File Document management Demo", "https://www.youtube.com/watch?v=qZ6OChZoO-I"],
  ["Finance Process Automation", "https://www.youtube.com/watch?v=f3MvrkozJO0"],
  ["Compliance Management System", "https://www.youtube.com/watch?v=a-9E_FADABU"],
  ["Audit ready with Kleeto", "https://www.youtube.com/watch?v=fNXZFNLBtBI"],
  ["Employee onboarding Demo", "https://www.youtube.com/watch?v=rRa4Gp4WXus"],
  ["Platform Walkthrough", "https://www.youtube.com/watch?v=qZ6OChZoO-I"],
  ["Access document", "https://www.youtube.com/watch?v=RxBUt6cCT58"],
  ["Kleephant Wisdom", "https://www.youtube.com/watch?v=RxBUt6cCT58"],
];

const linkedInPosts = [
  ["Digital HR Document Management", "https://surl.li/msrbke"],
  ["Streamline HR Documents", "https://surl.li/zbykcs"],
  ["Paperless HR Processes", "https://surl.li/qhtpcn"],
  ["HR MIS Reporting", "https://surl.li/yallpz"],
  ["HR Compliance + DMS", "https://surl.li/ijxsvu"],
  ["HR Event (ET HR)", "https://surl.lu/fpisaf"],
  ["Data Security System", "https://surl.lu/ekwgpd"],
  ["Digital Transformation", "https://surl.lu/ksjryx"],
  ["E-Nomination Module", "https://surl.lu/qkingo"],
];

const userState = new Map();

// -----------------------------------------------------------------------------
// Menus
// -----------------------------------------------------------------------------

function rootMenu(name) {
  return `👋 Hi ${name}\n\nChoose an option:\n\n1️⃣ Customer Menu\n2️⃣ Sales Menu`;
}

function salesMainMenu(name) {
  return (
    `👋 Hi ${name}\n\nWelcome to *Kleeto Sales Resource Center*\n\n` +
    "1️⃣ Product PPT\n2️⃣ Product Documents\n3️⃣ Demo Videos\n4️⃣ Product Images\n\n0️⃣ Back"
  );
}

function customerMainMenu() {
  return (
    "👋 Welcome to *Kleeto*\n\n" +
    "1️⃣ About Kleeto\n" +
    "2️⃣ Product Modules\n" +
    "3️⃣ Benefits\n" +
    "4️⃣ Request Demo\n" +
    "5️⃣ Careers / Join Us\n\n" +
    "0️⃣ Back to Main Menu"
  );
}

function salesPptMenu() {
  return [
    "*Select PPT*",
    "",
    "1. KLEETO - HR",
    "2. FINANCE & OTHERS",
    "3. DIGITAL SIGNATURE",
    "4. Off Boarding 2020",
    "5. Onboarding 2020",
    "6. Corporate Presentation",
    "7. Ice breaker PPT",
    "8. OPERATIONS HR PROCESS",
    "9. Document Generation",
    "10. Kleeto USP",
    "11. Invoice Processing",
    "12. XYZ Finance Process",
    "13. Kleeto Operations",
    "14. Kleeto Finance Functions",
    "15. Kleeto Legal Deck",
    "16. Cost Benefit Analysis",
    "",
    "0. Back",
  ].join("\n");
}

function salesDocMenu() {
  return [
    "*Select Document*",
    "",
    "1. Digi sign FAQ",
    "2. Aadhaar eSign FAQs",
    "3. XYZ finance process flow",
    "4. Sample Documents checklist",
    "5. Pre-SOP-Questionnaire-HR",
    "6. SOP Master Data Format",
    "7. LINKEDIN Messages",
    "8. Email Templates",
    "9. Kleeto PRICING Emails",
    "10. Introductory Emails",
    "11. Finance Playbook",
    "12. Legal Procurement Playbook",
    "13. Operations Playbook",
    "14. Benetton Case Study",
    "15. HFFC Case Study",
    "",
    "0. Back",
  ].join("\n");
}

function numberedLinks(title, items) {
  const lines = [`${title}`, ""];
  items.forEach(([name, url], index) => {
    lines.push(`${index + 1}. ${name}`, url, "");
  });
  lines.push("Type *0* to go back.");
  return lines.join("\n");
}

// -----------------------------------------------------------------------------
// State helpers
// -----------------------------------------------------------------------------

function cleanMessageBody(message) {
  return String(message.body || "").trim();
}

function normalizedCommand(message) {
  return cleanMessageBody(message).toLowerCase().replace(/\s+/g, "");
}

function safeFilename(name) {
  return String(name || "attachment")
    .replace(/[\\/:*?"<>|\r\n]+/g, "_")
    .slice(0, 160);
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function resetState(stateKey, salesUser) {
  const next = salesUser ? { menu: "root", step: null } : { menu: "customer", step: null };
  userState.set(stateKey, next);
  return next;
}

function getOrCreateState(stateKey, salesUser) {
  if (!userState.has(stateKey)) {
    resetState(stateKey, salesUser);
  }
  return userState.get(stateKey);
}

function clearTransientState(state) {
  delete state.demoName;
  delete state.demoCompany;
  delete state.demoEmail;
  delete state.careerProfile;
  delete state.file;
  delete state.fileTitle;
  delete state.lastList;
  state.step = null;
}

async function handleBack({ state, salesUser, reply }) {
  if (state.step === "ppt_list" || state.step === "doc_list") {
    state.step = null;
    return reply(salesMainMenu(salesUser?.name || "Sales User"));
  }

  if (state.step === "email_confirm") {
    const lastList = state.lastList;
    state.file = null;
    state.fileTitle = null;
    state.step = lastList || null;
    if (lastList === "ppt_list") return reply(salesPptMenu());
    if (lastList === "doc_list") return reply(salesDocMenu());
    return reply(salesMainMenu(salesUser?.name || "Sales User"));
  }

  if (state.step === "sales_content") {
    state.step = null;
    return reply(salesMainMenu(salesUser?.name || "Sales User"));
  }

  if (!state.step && state.lastList === "ppt_list") {
    state.step = "ppt_list";
    return reply(salesPptMenu());
  }

  if (!state.step && state.lastList === "doc_list") {
    state.step = "doc_list";
    return reply(salesDocMenu());
  }

  if (
    [
      "about",
      "modules",
      "benefits",
      "demo_name",
      "demo_company",
      "demo_email",
      "career_profile",
      "career_resume",
    ].includes(state.step)
  ) {
    clearTransientState(state);
    return reply(customerMainMenu());
  }

  if (state.menu === "sales") {
    state.menu = "root";
    state.step = null;
    return reply(rootMenu(salesUser?.name || "Sales User"));
  }

  if (state.menu === "customer" && salesUser) {
    state.menu = "root";
    state.step = null;
    return reply(rootMenu(salesUser.name));
  }

  return reply(customerMainMenu());
}

// -----------------------------------------------------------------------------
// Customer flow
// -----------------------------------------------------------------------------

async function handleCustomer({ message, command, state, phone, reply }) {
  const raw = cleanMessageBody(message);

  // Active flows MUST run before menu numbers. Otherwise a name like "1" or
  // company name "4" accidentally triggers a menu option.
  if (state.step === "demo_name") {
    if (!raw) return reply("❌ Please enter your *Full Name*:");
    state.demoName = raw;
    state.step = "demo_company";
    return reply("🏢 Please enter your *Company Name*:");
  }

  if (state.step === "demo_company") {
    if (!raw) return reply("❌ Please enter your *Company Name*:");
    state.demoCompany = raw;
    state.step = "demo_email";
    return reply("📧 Please enter your *Email Address*:");
  }

  if (state.step === "demo_email") {
    if (!isValidEmail(raw)) {
      return reply("❌ That email address does not look valid. Please enter it again:");
    }

    const demoName = state.demoName || "Not provided";
    const demoCompany = state.demoCompany || "Not provided";
    const demoEmail = raw;

    try {
      await sendEmail({
        to: DEMO_TO,
        subject: "New Demo Request via WhatsApp Bot",
        text:
          "New demo request received:\n\n" +
          `Name    : ${demoName}\n` +
          `Company : ${demoCompany}\n` +
          `Email   : ${demoEmail}\n` +
          `WhatsApp: ${phone ? `+${phone}` : "Unavailable / LID contact"}\n\n` +
          "Book a demo slot:\n" +
          "https://calendar.app.google/3yxtSP7bRxNockiH9",
      });
    } catch (error) {
      console.error("❌ Demo email failed:", error);
      return reply(
        "❌ I could not submit the demo request right now. Please try the email again in a moment or type *0* to cancel.",
      );
    }

    clearTransientState(state);
    return reply(
      `✅ *Thank you, ${demoName}!*\n\n` +
        "Your demo request has been received.\n" +
        "Our team will contact you within *24 hours*.\n\n" +
        `📧 ${demoEmail}\n` +
        `🏢 ${demoCompany}\n\n` +
        "📅 Choose a slot:\n" +
        "https://calendar.app.google/3yxtSP7bRxNockiH9\n\n" +
        "Type *menu* anytime to start over.",
    );
  }

  if (state.step === "career_profile") {
    if (!raw) return reply("❌ Please enter the *Job Profile / Designation*:");
    state.careerProfile = raw;
    state.step = "career_resume";
    return reply(
      "📄 Great! Please send/upload your *Resume / CV* as PDF, DOC, or DOCX.",
    );
  }

  if (state.step === "career_resume") {
    if (!message.hasMedia) {
      return reply("❌ Please attach your resume as a PDF, DOC, or DOCX file.");
    }

    const media = await downloadMediaCompat(message);
    if (!media?.data) {
      return reply(
        "❌ WhatsApp did not provide the resume file correctly. Please attach the document again and resend it.",
      );
    }

    if (media.mimetype && !CAREER_ALLOWED_MIME.has(media.mimetype)) {
      return reply("❌ Resume format not supported. Please send PDF, DOC, or DOCX only.");
    }

    const decodedSize = Buffer.byteLength(media.data, "base64");
    if (decodedSize > CAREER_MAX_BYTES) {
      return reply("❌ Resume is too large. Please send a file smaller than 15 MB.");
    }

    const designation = state.careerProfile || "Not Specified";
    const extension = media.mimetype?.includes("pdf")
      ? "pdf"
      : media.mimetype?.includes("wordprocessingml")
        ? "docx"
        : "doc";
    const filename = safeFilename(
      media.filename || `Resume_${phone || "candidate"}_${Date.now()}.${extension}`,
    );

    try {
      await sendEmail({
        to: CAREER_TO,
        cc: CAREER_CC,
        subject: `Candidate Resume - ${designation} | Kleeto Careers`,
        text:
          "Hi Meenu,\n\n" +
          `Please find the attached resume of the candidate applying for ${designation}.\n\n` +
          "Candidate Details:\n" +
          `• Designation / Profile: ${designation}\n` +
          `• WhatsApp / Phone: ${phone ? `+${phone}` : "Unavailable / LID contact"}\n` +
          `• Submission Date: ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}\n\n` +
          "Best regards,\nKleeto WhatsApp Bot",
        attachment: {
          filename,
          content: media.data,
          encoding: "base64",
          contentType: media.mimetype || undefined,
        },
      });
    } catch (error) {
      console.error("❌ Resume email failed:", error);
      return reply(
        "❌ I downloaded your resume but could not email it to HR. Please resend it in a moment or type *0* to cancel.",
      );
    }

    clearTransientState(state);
    return reply(
      `✅ *Thank you for sharing your resume!*\n\n` +
        `Our HR team will review your application for the *${designation}* position.\n\n` +
        `📧 Follow-up: *${CAREER_TO}*\n\n` +
        "Type *menu* anytime to return to the main menu.",
    );
  }

  if (["about", "modules", "benefits"].includes(state.step)) {
    return reply("Type *0* to go back to the menu.");
  }

  if (command === "1") {
    state.step = "about";
    return reply(
      `🏢 *About Kleeto*\n\n` +
        "Kleeto is a Digital Document Management & HR Process Automation platform that helps organizations go 100% paperless.\n\n" +
        "We offer:\n" +
        "✅ Smart Document Storage & Retrieval\n" +
        "✅ Digital Signatures (Aadhaar eSign / DSC)\n" +
        "✅ HR Process Automation (Onboarding, Offboarding)\n" +
        "✅ Compliance & Audit Management\n" +
        "✅ Finance Process Automation\n" +
        "✅ Multi-layer Data Security\n\n" +
        "🌐 Website: www.kleeto.in\n" +
        "📧 Email: sales@kleeto.in\n\n" +
        "Type *0* to go back to the menu.",
    );
  }

  if (command === "2") {
    state.step = "modules";
    return reply(
      `📦 *Kleeto Product Modules*\n\n` +
        "1️⃣ *Document Management System (DMS)*\n   Store, search & retrieve documents instantly\n\n" +
        "2️⃣ *Digital Signature*\n   Aadhaar eSign & DSC based signing\n\n" +
        "3️⃣ *HR Process Automation*\n   Onboarding, Offboarding, E-nomination\n\n" +
        "4️⃣ *Finance Automation*\n   Invoice processing, approvals & audit trail\n\n" +
        "5️⃣ *Compliance Management*\n   Stay audit-ready at all times\n\n" +
        "6️⃣ *Access Control & Security*\n   Role-based permissions & multi-layer protection\n\n" +
        "Type *0* to go back to the menu.",
    );
  }

  if (command === "3") {
    state.step = "benefits";
    return reply(
      `🌟 *Benefits of Kleeto*\n\n` +
        "💰 *Cost Savings*\n   Eliminate printing, storage & courier costs\n\n" +
        "⚡ *Speed & Efficiency*\n   Retrieve any document in seconds\n\n" +
        "🔒 *Security*\n   Encrypted storage with full audit trails\n\n" +
        "📋 *Compliance*\n   Always audit-ready\n\n" +
        "🌿 *Go Green*\n   100% paperless operations\n\n" +
        "🔗 *Easy Integration*\n   Connects with your existing HRMS / ERP\n\n" +
        "📈 *Scalable*\n   Grows with your organization\n\n" +
        "Type *0* to go back to the menu.",
    );
  }

  if (command === "4") {
    state.step = "demo_name";
    return reply(
      "📅 *Request a Demo*\n\nGreat! Let's set up your demo.\n\nPlease enter your *Full Name*:",
    );
  }

  if (command === "5") {
    state.step = "career_profile";
    return reply(
      "💼 *Kleeto Careers*\n\nThank you for your interest in joining Kleeto!\n\nPlease enter the *Job Profile / Designation* you are applying for:",
    );
  }

  return reply(customerMainMenu());
}

// -----------------------------------------------------------------------------
// Sales flow
// -----------------------------------------------------------------------------

async function sendSalesMaterial({ selected, state, listStep, replyTarget, reply }) {
  const filePath = path.resolve(__dirname, selected.path);

  if (!fs.existsSync(filePath)) {
    console.error("❌ Sales file not found:", filePath);
    return reply(`❌ File not found on the server: ${selected.title}`);
  }

  let media;
  try {
    media = MessageMedia.fromFilePath(filePath);
    await client.sendMessage(replyTarget, media, {
      sendMediaAsDocument: true,
    });
  } catch (error) {
    console.error("❌ Failed to send sales material:", error);
    return reply(`❌ Could not send ${selected.title}. Please contact the bot admin.`);
  }

  state.step = "email_confirm";
  state.lastList = listStep;
  state.file = filePath;
  state.fileTitle = selected.title;
  return reply(`📩 Send *${selected.title}* to your email? Reply YES or NO`);
}

async function handleSales({ command, state, salesUser, replyTarget, reply }) {
  if (!salesUser) {
    state.menu = "customer";
    state.step = null;
    return reply(customerMainMenu());
  }

  if (state.step === "ppt_list") {
    const selected = pptFiles[command];
    if (!selected) {
      return reply("❌ Invalid option. Choose 1-16 or type 0 to go back.");
    }
    return sendSalesMaterial({
      selected,
      state,
      listStep: "ppt_list",
      replyTarget,
      reply,
    });
  }

  if (state.step === "doc_list") {
    const selected = docFiles[command];
    if (!selected) {
      return reply("❌ Invalid option. Choose 1-15 or type 0 to go back.");
    }
    return sendSalesMaterial({
      selected,
      state,
      listStep: "doc_list",
      replyTarget,
      reply,
    });
  }

  if (state.step === "email_confirm") {
    if (command === "yes") {
      if (!state.file) {
        state.step = null;
        return reply("❌ No file is selected. Please choose the material again.");
      }

      try {
        await sendEmail({
          to: salesUser.email,
          subject: `Kleeto Sales Material - ${state.fileTitle || "Attachment"}`,
          text: "Please find the requested Kleeto sales material attached.",
          filePath: state.file,
        });
      } catch (error) {
        console.error("❌ Sales email failed:", error);
        return reply("❌ Email failed. Reply YES to retry or NO to skip email.");
      }

      state.file = null;
      state.fileTitle = null;
      state.step = null;
      return reply("✅ Email sent successfully!\n\nType *0* to return to the previous list or *menu* to start over.");
    }

    if (command === "no") {
      state.file = null;
      state.fileTitle = null;
      state.step = null;
      return reply("👍 Ok! No email sent.\n\nType *0* to return to the previous list or *menu* to start over.");
    }

    return reply("Please reply *YES* or *NO*, or type *0* to go back.");
  }

  if (state.step === "sales_content") {
    return reply("Type *0* to go back to the Sales Menu.");
  }

  if (command === "1") {
    state.step = "ppt_list";
    return reply(salesPptMenu());
  }

  if (command === "2") {
    state.step = "doc_list";
    return reply(salesDocMenu());
  }

  if (command === "3") {
    state.step = "sales_content";
    return reply(numberedLinks("🎬 *Kleeto Videos Library*", demoVideos));
  }

  if (command === "4") {
    state.step = "sales_content";
    return reply(numberedLinks("📸 *Kleeto LinkedIn Best Posts*", linkedInPosts));
  }

  return reply("❌ Invalid option.\n\n" + salesMainMenu(salesUser.name));
}

// -----------------------------------------------------------------------------
// Raw WhatsApp Store bridge
// -----------------------------------------------------------------------------
//
// WhatsApp Web 2.3000.104x changed internal message-key fields in July 2026.
// whatsapp-web.js 1.34.7 can still reach READY while its normal Msg -> Node event
// bridge silently stops delivering message/message_create events.  The fallback
// below listens to WAWebCollections.Msg directly and forwards a very small,
// stable envelope into the exact same bot handler.  Normal library events stay
// enabled; the existing de-duplication guard prevents double replies.

let rawBridgeExposed = false;
let rawBridgeWatchdog = null;

function rawPayloadToMessage(payload) {
  const from = String(payload?.from || "");
  const id = String(payload?.id || "");
  const fromMe = Boolean(payload?.fromMe);

  return {
    from,
    fromMe,
    body: String(payload?.body || ""),
    hasMedia: Boolean(payload?.hasMedia),
    type: payload?.type || "chat",
    mimetype: payload?.mimetype || null,
    filename: payload?.filename || null,
    timestamp: payload?.timestamp || Math.floor(Date.now() / 1000),
    id: {
      _serialized: id || null,
      $1: id || null,
      fromMe,
      remote: from,
      id: payload?.shortId || id || null,
    },
    _data: {
      from,
      t: payload?.timestamp || Math.floor(Date.now() / 1000),
      id: {
        _serialized: id || null,
        $1: id || null,
        fromMe,
        remote: from,
        id: payload?.shortId || id || null,
      },
    },
    async getContact() {
      const number = from.endsWith("@c.us")
        ? from.split("@")[0].replace(/\D/g, "")
        : null;
      return {
        id: { _serialized: from, $1: from },
        number,
      };
    },
    async reload() {
      return this;
    },
    async downloadMedia() {
      // Force downloadMediaCompat() onto its browser-side fallback, which is
      // precisely what we need for a message received through this raw bridge.
      throw new Error("RAW_STORE_BRIDGE_MEDIA_FALLBACK");
    },
    async reply(text) {
      return client.sendMessage(from, text);
    },
  };
}

async function installRawInboundBridge() {
  if (!client.pupPage || client.pupPage.isClosed()) return false;

  if (!rawBridgeExposed) {
    try {
      await client.pupPage.exposeFunction(
        "kleetoRawMessageEvent",
        async (payload) => {
          try {
            await handleIncomingMessage(
              rawPayloadToMessage(payload),
              "raw_store",
            );
          } catch (error) {
            console.error(
              "❌ RAW STORE MESSAGE ERROR:",
              error?.stack || error,
            );
          }
        },
      );
      rawBridgeExposed = true;
    } catch (error) {
      const text = String(error?.message || error);
      if (/already exists|has been already registered|exposed/i.test(text)) {
        rawBridgeExposed = true;
      } else {
        throw error;
      }
    }
  }

  const result = await client.pupPage.evaluate(() => {
    const serializeWid = (value) => {
      if (!value) return "";
      if (typeof value === "string") return value;
      if (value._serialized) return value._serialized;
      if (value.$1) return value.$1;
      try {
        const text = value.toString?.();
        return text && text !== "[object Object]" ? text : "";
      } catch (_) {
        return "";
      }
    };

    if (typeof window.kleetoRawMessageEvent !== "function") {
      return { ok: false, reason: "NODE_BINDING_MISSING" };
    }

    let collections;
    try {
      collections = window.require("WAWebCollections");
    } catch (error) {
      return {
        ok: false,
        reason: "WAWEB_COLLECTIONS_MISSING",
        message: error?.message || String(error),
      };
    }

    const Msg = collections?.Msg;
    if (!Msg || typeof Msg.on !== "function") {
      return { ok: false, reason: "MSG_COLLECTION_MISSING" };
    }

    if (window.__KLEETO_RAW_MESSAGE_LISTENER__) {
      return {
        ok: true,
        alreadyInstalled: true,
        messageCount: Msg.models?.length ?? null,
        webVersion: window.Debug?.VERSION || null,
        normalBridge: typeof window.onAddMessageEvent === "function",
      };
    }

    const listener = (msg) => {
      try {
        if (!msg) return;

        const fromMe = Boolean(msg.id?.fromMe);
        const from =
          serializeWid(msg.from) ||
          serializeWid(msg.id?.remote) ||
          serializeWid(msg.author) ||
          serializeWid(msg.to);

        // Without a remote chat id there is nowhere safe to reply.
        if (!from) return;

        const messageId =
          serializeWid(msg.id) ||
          `${fromMe ? "true" : "false"}_${from}_${msg.id?.id || msg.t || Date.now()}`;

        const mediaTypes = new Set([
          "image",
          "video",
          "audio",
          "ptt",
          "document",
          "sticker",
        ]);

        const payload = {
          id: messageId,
          shortId: msg.id?.id || null,
          from,
          fromMe,
          body: msg.body || msg.caption || "",
          type: msg.type || "chat",
          timestamp: msg.t || msg.timestamp || Math.floor(Date.now() / 1000),
          hasMedia: Boolean(
            msg.isMedia ||
              msg.mediaData ||
              msg.mimetype ||
              mediaTypes.has(msg.type),
          ),
          mimetype: msg.mimetype || msg.mediaData?.mimetype || null,
          filename: msg.filename || null,
        };

        Promise.resolve(window.kleetoRawMessageEvent(payload)).catch((error) => {
          console.error(
            "Kleeto raw bridge callback failed:",
            error?.message || error,
          );
        });
      } catch (error) {
        console.error(
          "Kleeto raw bridge serialization failed:",
          error?.message || error,
        );
      }
    };

    Msg.on("add", listener);
    window.__KLEETO_RAW_MESSAGE_LISTENER__ = listener;

    return {
      ok: true,
      alreadyInstalled: false,
      messageCount: Msg.models?.length ?? null,
      webVersion: window.Debug?.VERSION || null,
      normalBridge: typeof window.onAddMessageEvent === "function",
    };
  });

  if (result?.ok) {
    if (!result.alreadyInstalled) {
      console.log(
        `🛡️ Raw inbound bridge installed` +
          ` | WA Web: ${result.webVersion || "unknown"}` +
          ` | normal bridge: ${result.normalBridge ? "present" : "missing"}`,
      );
    }
    return true;
  }

  console.error("❌ Raw inbound bridge unavailable:", result);
  return false;
}

async function ensureRawInboundBridge() {
  try {
    await installRawInboundBridge();
  } catch (error) {
    console.error(
      "❌ Could not install raw inbound bridge:",
      error?.stack || error,
    );
  }
}

// -----------------------------------------------------------------------------
// Events
// -----------------------------------------------------------------------------

client.on("qr", (qr) => {
  console.log("📱 Scan this QR code with WhatsApp:");
  qrcode.generate(qr, { small: true });
});

client.on("authenticated", () => {
  console.log("✅ WhatsApp authenticated.");
});

client.on("ready", async () => {
  console.log("✅ Kleeto WhatsApp Bot is ready!");

  // Install a second, independent inbound event path.  On healthy versions it
  // simply de-duplicates against whatsapp-web.js's normal events; on affected
  // WA Web builds it keeps the bot receiving messages.
  await ensureRawInboundBridge();

  if (!rawBridgeWatchdog) {
    rawBridgeWatchdog = setInterval(() => {
      void ensureRawInboundBridge();
    }, 15_000);
    rawBridgeWatchdog.unref?.();
  }
});

client.on("auth_failure", (message) => {
  console.error("❌ WhatsApp authentication failed:", message);
});

client.on("disconnected", (reason) => {
  console.error("❌ WhatsApp disconnected:", reason);
});

// Some current WhatsApp Web builds have shown intermittent `message` event
// delivery problems. `message_create` is emitted for all created messages and
// is emitted before the incoming-only `message` event, so listen to both and
// deduplicate. This also gives us a raw event log before any identity lookup.
const recentlyProcessedMessages = new Map();

function incomingMessageKey(message) {
  const id = serializedId(message?.id) || serializedId(message?._data?.id);
  if (id) return id;

  return [
    messageFromId(message),
    message?.timestamp || message?._data?.t || "",
    cleanMessageBody(message),
  ].join("|");
}

function alreadyProcessedIncoming(message) {
  const now = Date.now();
  const key = incomingMessageKey(message);
  const previous = recentlyProcessedMessages.get(key);

  if (previous && now - previous < 30_000) return true;
  recentlyProcessedMessages.set(key, now);

  // Keep the cache bounded and remove old entries.
  if (recentlyProcessedMessages.size > 500) {
    for (const [cachedKey, time] of recentlyProcessedMessages) {
      if (now - time > 60_000) recentlyProcessedMessages.delete(cachedKey);
    }
  }

  return false;
}

async function handleIncomingMessage(message, eventName) {
  try {
    const inboundFrom = messageFromId(message);
    const fromMe = Boolean(
      message?.fromMe ?? message?.id?.fromMe ?? message?._data?.id?.fromMe,
    );

    // IMPORTANT: log before any filter so a received event can never disappear
    // silently while we debug WhatsApp Web compatibility.
    console.log(
      `📨 ${eventName}:`,
      "FROM:",
      inboundFrom || "UNRESOLVED",
      "| FROM_ME:",
      fromMe,
      "| BODY:",
      JSON.stringify(cleanMessageBody(message)),
      "| HAS_MEDIA:",
      Boolean(message?.hasMedia),
    );

    // Never answer messages sent by the bot account itself. Doing so can create
    // an automatic reply loop. Test the bot from a second WhatsApp number.
    if (fromMe) {
      console.log("↩️ Ignoring own/outgoing WhatsApp message.");
      return;
    }

    if (!inboundFrom) {
      console.warn("⚠️ Ignoring message because sender ID could not be resolved.");
      return;
    }
    if (inboundFrom === "status@broadcast") return;
    if (inboundFrom.endsWith("@g.us")) return;

    // message_create and message can both deliver the same incoming message.
    if (alreadyProcessedIncoming(message)) {
      console.log("↩️ Duplicate incoming event ignored:", incomingMessageKey(message));
      return;
    }

    const replyTarget = inboundFrom;
    const reply = async (text) => {
      try {
        return await client.sendMessage(replyTarget, text);
      } catch (sendError) {
        console.warn(
          "⚠️ client.sendMessage failed; trying message.reply():",
          sendError?.message || sendError,
        );
        return message.reply(text);
      }
    };
    const command = normalizedCommand(message);

    const { phone, stateKey } = await resolveSender(message);
    const salesUser = phone ? salesUsers[phone] || null : null;
    let state = getOrCreateState(stateKey, salesUser);

    console.log(
      "✅ INCOMING:",
      "PHONE:",
      phone || "UNRESOLVED",
      "| STATE_KEY:",
      stateKey,
      "| MSG:",
      command || "<media/empty>",
      "| MENU:",
      state.menu,
      "| STEP:",
      state.step || "-",
      "| FROM:",
      inboundFrom,
    );

    if (["hi", "hello", "menu", "start"].includes(command)) {
      state = resetState(stateKey, salesUser);
      console.log("💬 Greeting matched. Sending menu to", replyTarget);
      if (salesUser) return await reply(rootMenu(salesUser.name));
      return await reply(customerMainMenu());
    }

    if (command === "0") {
      return await handleBack({ state, salesUser, reply });
    }

    if (state.menu === "root") {
      if (!salesUser) {
        state.menu = "customer";
        return await handleCustomer({ message, command, state, phone, reply });
      }

      if (command === "1") {
        state.menu = "customer";
        state.step = null;
        return await reply(customerMainMenu());
      }

      if (command === "2") {
        state.menu = "sales";
        state.step = null;
        return await reply(salesMainMenu(salesUser.name));
      }

      return await reply("❌ Please choose 1 or 2.\n\n" + rootMenu(salesUser.name));
    }

    if (state.menu === "customer") {
      return await handleCustomer({ message, command, state, phone, reply });
    }

    if (state.menu === "sales") {
      return await handleSales({
        command,
        state,
        salesUser,
        replyTarget,
        reply,
      });
    }

    state = resetState(stateKey, salesUser);
    return await reply(salesUser ? rootMenu(salesUser.name) : customerMainMenu());
  } catch (error) {
    console.error("❌ MESSAGE HANDLER ERROR:", error?.stack || error);
    try {
      const target = messageFromId(message);
      if (target) {
        await client.sendMessage(
          target,
          "❌ Something went wrong while processing your message. Please type *menu* and try again.",
        );
      }
    } catch (sendError) {
      console.error("❌ Error reply also failed:", sendError?.message || sendError);
    }
  }
}

// Primary incoming event.
client.on("message", (message) => {
  void handleIncomingMessage(message, "message");
});

// Compatibility fallback. The dedupe guard prevents double replies when both
// events work normally.
client.on("message_create", (message) => {
  void handleIncomingMessage(message, "message_create");
});

// -----------------------------------------------------------------------------
// Health server + graceful shutdown
// -----------------------------------------------------------------------------

const app = express();
app.get("/", (_req, res) => {
  res.status(200).send("Kleeto WhatsApp Bot Running");
});
app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true, service: "kleeto-whatsapp-bot" });
});

const server = app.listen(PORT, () => {
  console.log(`🌐 Health server running on port ${PORT}`);
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n🛑 ${signal} received. Shutting down...`);

  server.close(() => {
    console.log("✅ HTTP server stopped.");
  });

  if (rawBridgeWatchdog) {
    clearInterval(rawBridgeWatchdog);
    rawBridgeWatchdog = null;
  }

  try {
    await client.destroy();
  } catch (error) {
    console.warn("⚠️ WhatsApp client destroy failed:", error?.message || error);
  }

  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  console.error("❌ Unhandled promise rejection:", reason);
});
process.on("uncaughtException", (error) => {
  console.error("❌ Uncaught exception:", error);
});

client.initialize().catch((error) => {
  console.error("❌ client.initialize() failed:", error);
});
