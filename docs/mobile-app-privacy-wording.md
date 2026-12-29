# Mobile app: draft privacy wording

**Draft. Not published.** Shruti must approve this wording before the app or the changes go live. The live policy is in `src/data/legal-documents.ts` (not Contentful). When approved, add the text there and change the version and effective date.

## Section 1, replace the first paragraph

> Shruti Turner is the data controller for personal information processed through this website, the Shruti Turner mobile app and the services described here.

## Section 2, add to the list

> - if you use the mobile app: the type of phone (Android or iPhone), a device name, the app version, when you logged in and last used the app, and your appearance settings

## New section after "Information we collect"

> **The mobile app**
>
> The app uses the same account as this website. When you log in, we email you a code and store a record of that login so you can stay logged in. A login ends when you log out, after 90 days without use, or when you delete your account. You can be logged in on up to five devices.
>
> To prevent misuse, we count requests for login codes and login attempts by email address and IP address.
>
> If the app stops working properly, it sends an error report to Sentry, our error-reporting provider. Personal details are removed before the report is sent. It includes technical information such as the type of device, the app version and what went wrong.

## Section 8, add

> You can delete your account in the app or on this website. [Delete your account](https://shrutiturner.co.uk/account-deletion) explains what is deleted, what is kept and for how long.

## To confirm before approval

- The app removes personal details, including IP addresses, before sending reports to Sentry, and the Sentry project does not store IP addresses.
- Which country Sentry stores the reports in.
- The wording of the new page at `/account-deletion`, including the steps in the app and how long payment records are kept.
