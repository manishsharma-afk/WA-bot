"use strict";

const { Client, LocalAuth, MessageMedia } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");
const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  host: "smtp.gmail.com",
  port: 587,
  secure: false,
  family: 4,
  auth: {
    user: "manish.kleeto@gmail.com",
    pass: "embl tivd uhgf pned",
  },
  tls: { rejectUnauthorized: false },
});

async function sendEmail(to, subject, text, filePath) {
  await transporter.sendMail({
    from: "manish.kleeto@gmail.com",
    to,
    subject,
    text,
    attachments: [{ path: filePath }],
  });
}

const client = new Client({
  authStrategy: new LocalAuth(),
  puppeteer: {
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
    ],
  },
});
const userState = {};
const salesUsers = {
  917870752287: { name: "Manish", email: "manish.sharma@kleeto.in" },
  919818168433: { name: "Manisha", email: "manisha.gupta@kleeto.in" },
  919599100283: { name: "Harsh", email: "harsh.pande@kleeto.in" },
  919871655887: { name: "Hitesh", email: "hitesh.bhardwaj@kleeto.in" },
  919810346580: { name: "Arun", email: "arun.rabra@kleeto.in" },
  919910664127: { name: "Sunil", email: "sunil.mahajan@kleeto.in" },
  918851687441: { name: "pankaj", email: "pankaj.mishra@kleeto.in" },
  919811202742: { name: "Rajeev", email: "rajeev.jamwal@kleeto.in" },
  916005949576: { name: "Nero", email: "rgtheking01@gmail.com" },
  917015709924: { name: "Govind", email: "govind.bhardwaj@kleeto.in" },
  917891420139: { name: "Prakash", email: "prakash.sharma@kleeto.in" },
  919910028249: { name: "Naresh", email: "naresh.chand1@kleeto.in" },
};

function salesMainMenu(name) {
  return (
    "👋 Hi " +
    name +
    "\n\nWelcome to *Kleeto Sales Resource Center*\n\n" +
    "1️⃣ Product PPT\n2️⃣ Product Documents\n3️⃣ Demo Videos\n4️⃣ Product Images"
  );
}
function customerMainMenu() {
  return (
    "👋 Welcome to *Kleeto*\n\n" +
    "1️⃣ About Kleeto\n2️⃣ Product Modules\n3️⃣ Benefits\n4️⃣ Request Demo\n5️⃣ Careers / Join Us\n\n" +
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

client.on("qr", (qr) => {
  qrcode.generate(qr, { small: true });
});
client.on("ready", () => {
  console.log("✅ Kleeto WhatsApp Bot is ready!");
});

function normalizeIndianPhone(idOrNumber) {
  let n = String(idOrNumber || "")
    .replace("@c.us", "")
    .replace("@s.whatsapp.net", "")
    .replace(/\D/g, "");

  // If number is 10 digits, add India code
  if (n.length === 10) {
    n = "91" + n;
  }

  return n;
}

client.on("message", async (message) => {
  try {
    const contact = await message.getContact();

    function getPhoneFromContact(contact, message) {
      let id = contact?.id?._serialized || "";

      // Prefer real phone contact id like 916005949576@c.us
      if (id.includes("@c.us")) {
        return id.split("@")[0].replace(/\D/g, "");
      }

      // Fallback to contact.number if available
      if (contact?.number) {
        let num = String(contact.number).replace(/\D/g, "");
        if (num.length === 10) num = "91" + num;
        return num;
      }

      // Last fallback: message.from, but this may be @lid
      return String(message.from || "")
        .split("@")[0]
        .replace(/\D/g, "");
    }

    const phone = getPhoneFromContact(contact, message);

    const replyTarget = message.from;
    const msg = message.body.trim().toLowerCase().replace(/\s+/g, "");

    const salesUser = salesUsers[phone];
    const salesName = salesUser ? salesUser.name : null;

    // console.log("message.from:", message.from);
    // console.log("contact.id._serialized:", contact.id?._serialized);
    // console.log("FINAL PHONE USED:", phone);
    // console.log("IS SALES:", !!salesUser, salesName || "NO");

    if (!userState[phone]) {
      userState[phone] = {};
    }
    const state = userState[phone];

    console.log(
      "PHONE:",
      phone,
      "| MSG:",
      msg,
      "| STEP:",
      state.step,
      "| MENU:",
      state.menu,
      "| FROM:",
      message.from,
    );

    // ── helper so replies always go to the right place ──────────────────
    const reply = (text) => client.sendMessage(replyTarget, text);

    // =====================================================================
    // GREETING
    // =====================================================================
    if (msg === "hi" || msg === "hello" || msg === "menu") {
      if (salesName) {
        userState[phone] = { menu: "root" };
        return await reply(
          "👋 Hi " +
            salesName +
            "\n\nChoose an option:\n\n" +
            "1️⃣ Customer Menu\n2️⃣ Sales Menu",
        );
      }
      userState[phone] = { menu: "customer" };
      return await reply(customerMainMenu());
    }

    // =====================================================================
    // BACK BUTTON (0)
    // =====================================================================
    if (msg === "0") {
      if (state.step === "ppt_list") {
        state.step = null;
        return await reply(salesMainMenu(salesName));
      }
      if (state.step === "doc_list") {
        state.step = null;
        return await reply(salesMainMenu(salesName));
      }
      if (!state.step && state.lastStep === "ppt_list") {
        state.step = "ppt_list";
        state.lastStep = null;
        return await reply(salesPptMenu());
        return await reply(
          "📊 *Select PPT*\n\n1️⃣ KLEETO - HR\n2️⃣ FINANCE & OTHERS\n3️⃣ DIGITAL SIGNATURE\n" +
            "4️⃣ Off Boarding\n5️⃣ Onboarding\n6️⃣ Corporate\n7️⃣ Ice breaker\n8️⃣ Operations\n" +
            "9️⃣ Document Gen\n🔟 USP\n11. Invoice Processing\n\n0️⃣ Back",
        );
      }
      if (!state.step && state.lastStep === "doc_list") {
        state.step = "doc_list";
        state.lastStep = null;
        return await reply(salesDocMenu());
        return await reply(
          "📄 *Select Document*\n\n1️⃣ Digi sign FAQ\n2️⃣ Aadhaar eSign FAQs\n" +
            "3️⃣ XYZ finance process flow\n4️⃣ Sample Documents checklist\n5️⃣ Pre-SOP-Questionnaire-HR\n" +
            "6️⃣ SOP Master Data Format\n7️⃣ LINKEDIN Messages\n8️⃣ Email Templates\n" +
            "9️⃣ Kleeto PRICING Emails\n🔟 Introductory Emails\n\n0️⃣ Back",
        );
      }
      if (state.menu === "customer" && state.step) {
        state.step = null;
        return await reply(customerMainMenu());
      }
      if (state.menu === "customer") {
        if (salesName) {
          userState[phone] = { menu: "root" };
          return await reply(
            "👋 Hi " +
              salesName +
              "\n\nChoose an option:\n\n" +
              "1️⃣ Customer Menu\n2️⃣ Sales Menu",
          );
        }
        return await reply(customerMainMenu());
      }
      return;
    }

    // =====================================================================
    // PPT STEP
    // =====================================================================
    if (state.step === "ppt_list") {
      if (state.menu !== "sales") return;

      const pptFiles = {
        1: { path: "/files/ppt/hr.pdf", title: "KLEETO HR" },
        2: { path: "/files/ppt/finance.pptx", title: "Finance & Others" },
        3: {
          path: "/files/ppt/digital-signature.pptx",
          title: "Digital Signature",
        },
        4: { path: "/files/ppt/offboarding.pptx", title: "Off Boarding" },
        5: { path: "/files/ppt/onboarding.pptx", title: "Onboarding" },
        6: {
          path: "/files/ppt/corporate.pptx",
          title: "Corporate Presentation",
        },
        7: { path: "/files/ppt/icebreaker.pptx", title: "Ice Breaker" },
        8: { path: "/files/ppt/operations.pptx", title: "Operations HR" },
        9: {
          path: "/files/ppt/doc-generation.pptx",
          title: "Document Generation",
        },
        10: { path: "/files/ppt/usp.pptx", title: "Kleeto USP" },
        11: {
          path: "/files/ppt/Invoice processing.pptx",
          title: "Invoice Processing",
        },
        12: {
          path: "/files/ppt/XYZ_Finance_Process.pptx",
          title: "Xyz Finance Process",
        },
        13: {
          path: "/files/ppt/Kleeto_Operations_5_Slide_Deck.pptx",
          title: "Kleeto Operations",
        },
        14: {
          path: "/files/ppt/Kleeto_Finance_Function_Deck (1).pptx",
          title: "Kleeto Finance Functions",
        },
        15: {
          path: "/files/ppt/Kleeto_Legal_Deck_ (1).pptx",
          title: "Kleeto Legal Deck",
        },
        16: {
          path: "/files/ppt/Kleeto Cost_Benefit_Analysis (1).pdf",
          title: "Cost Benefit analysis",
        },
      };

      if (!pptFiles[msg]) {
        return await reply(
          "❌ Invalid option. Choose 1-15 or type 0 to go back.",
        );
      }
      const selected = pptFiles[msg];
      const filePath = __dirname + selected.path;
      let media;
      try {
        media = MessageMedia.fromFilePath(filePath);
      } catch (err) {
        return await reply("❌ File not found: " + selected.title);
      }

      state.step = null;
      state.lastStep = "ppt_list";
      state.file = filePath;
      await client.sendMessage(replyTarget, media);
      await reply(
        "📩 Send *" + selected.title + "* to your email? Reply YES or NO",
      );
      return;
    }

    // =====================================================================
    // DOC STEP
    // =====================================================================
    if (state.step === "doc_list") {
      if (state.menu !== "sales") return;

      const docFiles = {
        1: {
          path: "/files/doc/SECURITY-Digital platform details.docx",
          title: "Digi Sign FAQ",
        },
        2: {
          path: "/files/doc/Aadhaar eSign FAQs.doc",
          title: "Aadhaar eSign FAQs",
        },
        3: {
          path: "/files/doc/XYZ finance process flow - Existing & proposed.pptx",
          title: "Finance Process Flow",
        },
        4: {
          path: "/files/doc/Sample Documents checklist with mandatory docs.xlsx",
          title: "Sample Documents Checklist",
        },
        5: {
          path: "/files/doc/Pre-SOP-Questionnaire-HR New.xlsx",
          title: "Pre SOP HR",
        },
        6: {
          path: "/files/doc/Master Data Format.xlsx",
          title: "SOP Master Data",
        },
        7: {
          path: "/files/doc/LINKEDIN Messages for connections and follow ups.doc",
          title: "LinkedIn Messages",
        },
        8: {
          path: "/files/doc/Short Email Templates.doc",
          title: "Email Templates",
        },
        9: {
          path: "/files/doc/Kleeto PRICING Emails.doc",
          title: "Pricing Emails",
        },
        10: {
          path: "/files/doc/Introductory Emails for Clients.doc",
          title: "Intro Emails",
        },
        11: {
          path: "/files/doc/Kleeto Finance playbook.pdf",
          title: "Finance Playbook",
        },
        12: {
          path: "/files/doc/Kleeto Legal Procurement Playbook.pdf",
          title: "Legal Procurement Playbook",
        },
        13: {
          path: "/files/doc/Kleeto Operations Playbook.pdf",
          title: "Operations Playbook",
        },
        14: {
          path: "/files/doc/Benetton_Kleeto_Case_Study 0.1.pdf",
          title: "Benetton Case Study",
        },
        15: {
          path: "/files/doc/Kleeto_HFFC_Case_Study (1).pdf",
          title: "HFFC Case Study",
        },
      };

      if (!docFiles[msg]) {
        return await reply(
          "❌ Invalid option. Choose 1-15 or type 0 to go back.",
        );
      }
      const selected = docFiles[msg];
      const filePath = __dirname + selected.path;
      let media;
      try {
        media = MessageMedia.fromFilePath(filePath);
      } catch (err) {
        return await reply("❌ File not found: " + selected.title);
      }

      state.step = null;
      state.lastStep = "doc_list";
      state.file = filePath;
      await client.sendMessage(replyTarget, media);
      await reply(
        "📩 Send *" + selected.title + "* to your email? Reply YES or NO",
      );
      return;
    }

    // =====================================================================
    // ROOT MENU
    // =====================================================================
    if (state.menu === "root") {
      if (msg === "1") {
        userState[phone] = { menu: "customer" };
        return await reply(customerMainMenu());
      }
      if (msg === "2") {
        userState[phone] = { menu: "sales" };
        return await reply(salesMainMenu(salesName));
      }
      return await reply("❌ Please choose 1 or 2.");
    }

    // =====================================================================
    // CUSTOMER MENU ✅ FULLY WORKING
    // =====================================================================
    if (state.menu === "customer") {
      // Option 1 — About Kleeto
      if (msg === "1") {
        state.step = "about";
        return await reply(
          `🏢 *About Kleeto*

Kleeto is a Digital Document Management & HR Process Automation platform that helps organizations go 100% paperless.

We offer:
✅ Smart Document Storage & Retrieval
✅ Digital Signatures (Aadhaar eSign / DSC)
✅ HR Process Automation (Onboarding, Offboarding)
✅ Compliance & Audit Management
✅ Finance Process Automation
✅ Multi-layer Data Security

🌐 Website: www.kleeto.in
📧 Email: sales@kleeto.in

Type *0* to go back to the menu.`,
        );
      }

      // Option 2 — Product Modules
      if (msg === "2") {
        state.step = "modules";
        return await reply(
          `📦 *Kleeto Product Modules*

1️⃣ *Document Management System (DMS)*
   Store, search & retrieve documents instantly

2️⃣ *Digital Signature*
   Aadhaar eSign & DSC based signing

3️⃣ *HR Process Automation*
   Onboarding, Offboarding, E-nomination

4️⃣ *Finance Automation*
   Invoice processing, approvals & audit trail

5️⃣ *Compliance Management*
   Stay audit-ready at all times

6️⃣ *Access Control & Security*
   Role-based permissions & multi-layer protection

Type *0* to go back to the menu.`,
        );
      }

      // Option 3 — Benefits
      if (msg === "3") {
        state.step = "benefits";
        return await reply(
          `🌟 *Benefits of Kleeto*

💰 *Cost Savings*
   Eliminate printing, storage & courier costs

⚡ *Speed & Efficiency*
   Retrieve any document in seconds

🔒 *Security*
   Encrypted storage with full audit trails

📋 *Compliance*
   Always audit-ready, zero penalties

🌿 *Go Green*
   100% paperless operations

🔗 *Easy Integration*
   Connects with your existing HRMS / ERP

📈 *Scalable*
   Grows with your organization

Type *0* to go back to the menu.`,
        );
      }

      // Option 4 — Request Demo
      if (msg === "4") {
        state.step = "demo_name";
        return await reply(
          "📅 *Request a Demo*\n\nGreat! Let's set up your demo.\n\nPlease enter your *Full Name*:",
        );
      }

      // Option 5 — Careers / Join Us
      if (msg === "5") {
        state.step = "careers";
        return await reply(
          `💼 *Careers / Join Us*

Please check our current openings here:
https://www.kleeto.in/careers.php

These are the current open positions at Kleeto.
Kindly apply if your profile matches any of the available job opportunities.

Type *0* to go back to the menu.`,
        );
      }

      // Demo: collect name
      if (state.step === "demo_name") {
        state.demoName = message.body.trim();
        state.step = "demo_company";
        return await reply("🏢 Please enter your *Company Name*:");
      }

      // Demo: collect company
      if (state.step === "demo_company") {
        state.demoCompany = message.body.trim();
        state.step = "demo_email";
        return await reply("📧 Please enter your *Email Address*:");
      }

      // Demo: collect email → notify sales team
      if (state.step === "demo_email") {
        const demoName = state.demoName;
        const demoCompany = state.demoCompany;
        const demoEmail = message.body.trim();
        state.step = null;

        try {
          await transporter.sendMail({
            from: "manish.kleeto@gmail.com",
            to: ["manish.sharma@kleeto.in"],
            subject: "🔔 New Demo Request via WhatsApp Bot",
            text:
              "New demo request received:\n\n" +
              "Name    : " +
              demoName +
              "\n" +
              "Company : " +
              demoCompany +
              "\n" +
              "Email   : " +
              demoEmail +
              "\n" +
              "WhatsApp: +" +
              phone +
              "\n\n" +
              "📅 Book your demo slot here:\n" +
              "https://calendar.app.google/3yxtSP7bRxNockiH9\n\n" +
              "Our team will also reach out to you shortly.",
          });
        } catch (e) {
          console.error("Demo email failed:", e.message);
        }

        return await reply(
          "✅ *Thank you, " +
            demoName +
            "!*\n\n" +
            "Your demo request has been received.\n" +
            "Our team will contact you within *24 hours*.\n\n" +
            "📧 " +
            demoEmail +
            "\n" +
            "🏢 " +
            demoCompany +
            "\n\n" +
            "📅 If you want to choose a slot by yourself:\n" +
            "https://calendar.app.google/3yxtSP7bRxNockiH9\n\n" +
            "Type *menu* anytime to start over.",
        );
      }

      // If in a content step and types anything except 0
      if (
        state.step === "about" ||
        state.step === "modules" ||
        state.step === "benefits" ||
        state.step === "careers"
      ) {
        return await reply("Type *0* to go back to the menu.");
      }

      // Fallback
      return await reply(customerMainMenu());
    }

    // =====================================================================
    // SALES MENU
    // =====================================================================
    if (state.menu === "sales") {
      if (msg === "1") {
        state.step = "ppt_list";
        return await reply(salesPptMenu());
        return await reply(
          "📊 *Select PPT*\n\n1️⃣ KLEETO - HR\n2️⃣ FINANCE & OTHERS\n3️⃣ DIGITAL SIGNATURE\n" +
            "4️⃣ Off Boarding 2020\n5️⃣ Onboarding 2020\n6️⃣ Corporate Presentation\n" +
            "7️⃣ Ice breaker PPT\n8️⃣ OPERATIONS HR PROCESS\n9️⃣ Document Generation\n" +
            "🔟 Kleeto USP\n11. Invoice Processing\n\n0️⃣ Back",
        );
      }

      if (msg === "2") {
        state.step = "doc_list";
        return await reply(salesDocMenu());
        return await reply(
          "📄 *Select Document*\n\n1️⃣ Digi sign FAQ\n2️⃣ Aadhaar eSign FAQs\n" +
            "3️⃣ XYZ finance process flow\n4️⃣ Sample Documents checklist\n5️⃣ Pre-SOP-Questionnaire-HR\n" +
            "6️⃣ SOP Master Data Format\n7️⃣ LINKEDIN Messages\n8️⃣ Email Templates\n" +
            "9️⃣ Kleeto PRICING Emails\n🔟 Introductory Emails\n\n0️⃣ Back",
        );
      }

      // ✅ Option 3 — Demo Videos (NEW URLs)
      if (msg === "3") {
        return await reply(
          `🎬 *Kleeto Videos Library*

1. Kleeto Introduction
https://www.youtube.com/watch?v=UiXgWD5i0NI

2. Document Management System Overview
https://www.youtube.com/watch?v=kT2Nkq0wSUE

3. Digital Signature Process (e-Hastakshar)
https://www.youtube.com/watch?v=UjNl0Do_dyM

4. Aadhaar eSign Explained
https://www.youtube.com/watch?v=viOD5JX3FfQ

5. Integration with Other Solution
https://www.youtube.com/watch?v=Ye_ptHaepaE

6. E-nomination
https://www.youtube.com/watch?v=RIPalrgg3js

7. Paperless HR Process
https://www.youtube.com/watch?v=f3MvrkozJO0

8. Multi layer Protection Kleeto
https://www.youtube.com/watch?v=gAok1QoqvfE

9. Employee File Document management Demo
https://www.youtube.com/watch?v=qZ6OChZoO-I

10. Finance Process Automation
https://www.youtube.com/watch?v=f3MvrkozJO0

11. Compliance Management System
https://www.youtube.com/watch?v=a-9E_FADABU

12. Audit ready with Kleeto
https://www.youtube.com/watch?v=fNXZFNLBtBI

13. Employee onboarding Demo
https://www.youtube.com/watch?v=rRa4Gp4WXus

14. Platform Walkthrough
https://www.youtube.com/watch?v=qZ6OChZoO-I

15. Access document
https://www.youtube.com/watch?v=RxBUt6cCT58

16. Kleephant Wisdom
https://www.youtube.com/watch?v=RxBUt6cCT58`,
        );
      }

      // ✅ Option 4 — Product Images / LinkedIn Posts (NEW URLs)
      if (msg === "4") {
        return await reply(
          `📸 *Kleeto LinkedIn Best Posts*

1. Digital HR Document Management
https://surl.li/msrbke

2. Streamline HR Documents
https://surl.li/zbykcs

3. Paperless HR Processes
https://surl.li/qhtpcn

4. HR MIS Reporting
https://surl.li/yallpz

5. HR Compliance + DMS
https://surl.li/ijxsvu

6. HR Event (ET HR)
https://surl.lu/fpisaf

7. Data Security System
https://surl.lu/ekwgpd

8. Digital Transformation
https://surl.lu/ksjryx

9. E-Nomination Module
https://surl.lu/qkingo`,
        );
      }

      if (msg === "yes") {
        const file = state.file;
        if (!file) return await reply("❌ No file selected.");
        if (!salesUser || !salesUser.email)
          return await reply("❌ Email not found.");
        try {
          await sendEmail(
            salesUser.email,
            "Kleeto Sales Material",
            "Please find the attachment.",
            file,
          );
          state.file = null;
          return await reply("✅ Email sent successfully!");
        } catch (err) {
          return await reply("❌ Email failed.");
        }
      }

      if (msg === "no") {
        state.file = null;
        return await reply("👍 Ok! No email sent.");
      }

      return await reply("❌ Invalid option.\n\n" + salesMainMenu(salesName));
    }
  } catch (err) {
    console.error("❌ ERROR:", err.message);
  }
});

const express = require("express");

const app = express();

app.get("/", (req, res) => {
  res.send("Kleeto WhatsApp Bot Running");
});

const PORT = process.env.PORT || 8080;

app.listen(PORT, () => {
  console.log(`Server running on ${PORT}`);
});

client.initialize();
