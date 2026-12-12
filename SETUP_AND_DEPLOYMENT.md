# Shri Prem Mandir — Production Setup & Deployment Guide

## 1. Overview
- **Temple Name**: Shri Prem Mandir (श्री प्रेम मंदिर)
- **Location**: Mataji Park, Dabouli, Uttar Pradesh, India
- **Contact**: Mr. Manish Sharma · `+91 9935418739`

## 2. Firebase Firestore & Authentication Setup
- Firestore and Google Authentication are provisioned via `firebase-applet-config.json`.
- Security rules are defined in `firestore.rules` (enforcing strict schema validation, PII isolation on `bookings` and `donations`, query-level moderation on `gallery` and `videos`, and verified admin access).
- Primary Administrator email: `mail2monesh@gmail.com`. Sign in on `/admin` with Google, then click **Sync Default Content to DB** to populate Firestore collections (`deities`, `aarti`, `festivals`, `gallery`, `videos`, `website_settings`) so every text, schedule, and deity photo can be edited directly from the dashboard.

## 3. Free Direct UPI QR Donations (No Paid Gateway Required)
- Temple donations and seva offerings use the direct **Manish Sharma UPI QR Code** (`+91 9935418739`) across the site — zero gateway fees or merchant API keys needed.

## 4. Uploading Temple Photos & Videos & Admin Permissions
- Log in to `/admin` using the Primary Admin Gmail (`mail2monesh@gmail.com`).
- Configure **Admin #2 Gmail** or approve/revoke **User Upload Permission Requests** inside **Admin -> Admins & Permissions**.
- Upload multiple photos (JPG, PNG, WEBP) or videos (MP4, WEBM, MOV) directly from Android, iPhone, or Windows PC under **Photos & Videos**, **Gallery**, **Online Aarti**, or **Deities**.

## 5. Deployment
- Build command: `npm run build`
- Start command: `npm start` (`tsx server.ts`)
- Ensure `PORT=3000` (or platform default). No paid payment-gateway secrets are required.
