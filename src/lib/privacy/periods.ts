/** How long information is kept. Everything that deletes or explains uses these values. */
export const RETENTION = {
  healthMonths: 6,
  accountMonths: 12,
  participationYears: 3,
  paymentYears: 3,
  eventPracticalMonths: 6,
  declinedEnquiryMonths: 6,
  liveChatDays: 30,
  dataDownloadDays: 30,
  firstWarningDays: 30,
  finalWarningDays: 7,
} as const;
