# Dealpulse 
### AI-Powered CRM & Customer Intelligence Platform

**Turn Leads Into Relationships. Turn Insights Into Action.**

Dealpulse is an AI-powered Customer Relationship Management (CRM) platform that helps businesses manage leads, understand customer potential, streamline follow-ups, and communicate with customers through WhatsApp — all from one centralized workspace.

🌐 **Live Demo:** https://dealpulse-ulkv.vercel.app/

---

## 🎯 The Problem

Businesses often struggle with scattered customer information, manual lead qualification, delayed responses, and missed follow-ups.

Traditional workflows make it difficult for sales teams to identify promising leads and maintain consistent customer communication.

## 💡 Our Solution

Dealpulse provides company-scoped workspaces, role-based CRM access, lead management, AI-powered intelligence, and customer communication.

It helps businesses organize customer data, analyze leads, prioritize opportunities, and take action through integrated WhatsApp communication.

## ✨ Key Features

- **Lead Management:** Create, organize, and manage customer leads in one place.
- **AI Intelligence:** Analyze lead information, generate insights, and support lead prioritization.
- **Smart Lead Scoring:** Classify leads into Hot, Warm, and Cold categories.
- **WhatsApp Integration:** Send and receive customer messages through Twilio.
- **Telegram Integration:** Connect a company-owned Telegram bot for inbound and outbound conversations.
- **Conversations:** Maintain centralized customer communication history.
- **Customer Management:** Manage customer profiles and CRM notes.
- **Follow-ups:** Organize customer follow-up activities.
- **Analytics Dashboard:** Monitor leads, conversions, and sales activities.

## 🔄 How It Works

1. **Capture:** Create a new customer lead.
2. **Analyze:** Trigger AI-powered lead analysis.
3. **Decide:** Review lead qualification and recommendations.
4. **Act:** Communicate with customers through WhatsApp.
5. **Manage:** Maintain conversations, notes, and follow-ups.
6. **Measure:** Monitor business performance through analytics.

## 🛠️ Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React.js, Vite |
| Backend | Node.js, Express.js |
| Database | MongoDB |
| AI Intelligence | Configured AI analysis provider |
| Messaging | Twilio WhatsApp API |
| Deployment | Vercel |
| Testing | Automated Backend & Frontend Tests |

## 🏗️ Architecture

```text
                 DEALPULSE
                     |
              React Frontend
                     |
              Express Backend
                     |
        +------------+------------+
        |            |            |
     MongoDB     AI Engine      Twilio
        |            |            |
   CRM Records   Lead Insights  WhatsApp
        |                         |
        +------------+------------+
                     |
              CRM Conversations
                     |
                 Analytics
```

## 🔐 Security

- Company-scoped backend authorization for CRM data.
- Environment-based configuration.
- Short-lived HttpOnly access cookies, rotating refresh tokens, session revocation, and CSRF checks.
- Customer data stored centrally in MongoDB.
- Twilio and Telegram credentials never returned to the frontend.

## Operations and tenant ownership

The backend uses `JWT_SECRET` (at least 32 characters in production), `CORS_ORIGINS`, and secure cookies. Telegram bot configuration additionally requires `TELEGRAM_WEBHOOK_BASE_URL` (HTTPS) and a 32-byte `TELEGRAM_ENCRYPTION_KEY` encoded as 64 hexadecimal characters. Twilio inbound messages require a verified `WHATSAPP_COMPANY_ID`; they are not assigned to a default workspace.

## Platform and workspace onboarding

- Normal users register at `/register` without choosing a company, then browse active workspaces and request membership.
- Company owners submit an application at `/company-register`. Submission creates only a pending registration; it does not create a workspace or grant CRM access.
- The existing Super Admin bootstrap script creates platform administrators. A Super Admin reviews applications in the platform portal and can approve, reject, suspend, or reactivate companies.
- On approval, HeadPlus creates the company workspace and its Company Admin owner. Company Admins review membership requests and choose the applicant's permitted Manager or Employee role.
- Company Admins can manage company details, teams, assignments, and invitations. Managers can invite Employees and access their authorized team only.
- No new environment variables are required for these flows. The existing email settings (`RESEND_API_KEY`, `EMAIL_FROM`) are optional for delivery; requests remain visible in the authenticated platform or company review queue when email is not configured.

To inventory records with missing or null `companyId`, explicitly set `MONGO_URI` to the intended database and run:

```sh
node backend/scripts/tenantOwnershipAudit.js
```

The audit is read-only by default and reports record IDs and counts. Applying ownership requires a reviewed JSON mapping with `model`, `recordId`, `companyId`, `verifiedBy`, and `evidence` for each record, plus explicit `--apply` and `--approval=<review-reference>` arguments. Existing ownership conflicts are rejected; unmapped records remain unchanged. The script does not delete records.

Create the initial platform administrator once, using `SUPER_ADMIN_NAME`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` (at least 16 characters), and an explicitly selected `MONGO_URI`:

```sh
node backend/scripts/bootstrapSuperAdmin.js --confirm
```

The bootstrap refuses to modify an existing account and never prints the password.

## 🚀 Live Application

**Try Dealpulse:** https://dealpulse-ulkv.vercel.app/

**Backend API:** https://dealpulse-teal.vercel.app/

## 👨‍💻 Project

Built as a hackathon project to make customer relationship management more intelligent, connected, and actionable.

**GitHub:** https://github.com/Shivam-0555

---

### Our Vision

**Better Customer Intelligence. Smarter Decisions. Stronger Relationships.**

Dealpulse — From Lead Management to Intelligent Customer Engagement.
