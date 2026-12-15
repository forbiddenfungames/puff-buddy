# Publish the Puff Buddy name

## Deploy the public pages

1. Release the rename on `main` and wait for **Deploy to GitHub Pages** to finish. Keep the existing origin, `https://puff.forbiddenfungames.com`, so people can reopen guest journals in the browser that saved them. [Deployment workflow](https://github.com/forbiddenfungames/puff-buddy/actions/workflows/deploy.yml) · [Pages settings](https://github.com/forbiddenfungames/puff-buddy/settings/pages)
2. Open the journal, About page and Privacy Policy while signed out. Check that each shows **Puff Buddy** and that the privacy link on About opens the same policy you plan to submit to Google. [Journal](https://puff.forbiddenfungames.com/) · [About](https://puff.forbiddenfungames.com/about.html) · [Privacy Policy](https://puff.forbiddenfungames.com/privacy.html)

## Update Firebase and Google sign-in

Use the existing project, `puff-tracker-7781e`, and its existing OAuth client so returning users reach their synced journals.

1. In Firebase **Project settings → General**, set **Public-facing name** to **Puff Buddy**. Under **Authentication → Sign-in method → Google**, check the support email and public-facing name if those fields appear. Under **Authentication → Settings → Authorized domains**, confirm `puff.forbiddenfungames.com` is listed. [Project settings](https://console.firebase.google.com/project/puff-tracker-7781e/settings/general) · [Sign-in providers](https://console.firebase.google.com/project/puff-tracker-7781e/authentication/providers) · [Firebase naming help](https://support.google.com/firebase/answer/9137752?hl=en)
2. In Google Auth Platform, open **Branding** and enter the values below. Use a monitored address for developer contacts. For domain verification, use a Google account that is both a project owner or editor and a verified owner of the domain in Search Console. [Project branding](https://console.cloud.google.com/auth/branding?project=puff-tracker-7781e) · [Google’s verification guide](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification)

   | Branding field                    | Value                                                                                              |
   | --------------------------------- | -------------------------------------------------------------------------------------------------- |
   | App name                          | Puff Buddy                                                                                         |
   | App logo                          | [Smiling Puff Buddy logo, 120 × 120 PNG](../branding/puff-buddy-smile-120.png)                     |
   | User support email                | `forbiddenfungames@gmail.com` (select the monitored account)                                       |
   | Application home page             | [https://puff.forbiddenfungames.com/about.html](https://puff.forbiddenfungames.com/about.html)     |
   | Application privacy policy link   | [https://puff.forbiddenfungames.com/privacy.html](https://puff.forbiddenfungames.com/privacy.html) |
   | Authorized domain for these links | `forbiddenfungames.com`                                                                            |

   Google also lists a terms-of-service URL among the links required for external production apps. This repository includes About and Privacy pages only. Use your existing published terms on a verified domain, or publish them before submitting for verification. [Google’s app domain requirements](https://support.google.com/cloud/answer/15549049?hl=en)

3. Save the draft. For an external production app, select **Verify branding** when offered. If Google reports an issue, open **View issues**, correct it and resubmit. At **Ready to publish**, select **Publish branding** within seven days. The new name and logo become public when the verified brand is published. [Google’s branding and publication steps](https://support.google.com/cloud/answer/15549049?hl=en)

## Check the result

- In a private window, open the live journal and choose **Sign in with Google** with a test account that has never authorized the app. Check the name, logo and privacy link on Google’s consent screen. The account chooser can also display the existing sign-in domain, `puff-tracker-7781e.firebaseapp.com`. [Firebase sign-in domain behavior](https://firebase.google.com/docs/auth/web/google-signin#customizing-the-redirect-domain-for-google-sign-in)
- In the original browser profile, confirm a known guest session still appears while signed out. Then sign in with a returning test account and confirm its previous history appears and any pending sync message clears.
- For Google Search results, inspect `https://puff.forbiddenfungames.com/` in Search Console and select **Request indexing**. Google chooses the site name from the homepage and other signals. Recrawling can take days to weeks. [Search Console](https://search.google.com/search-console) · [How Google selects site names](https://developers.google.com/search/docs/appearance/site-names)
