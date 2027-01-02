/** How long information is kept. Everything that deletes or explains uses these values. */
export const RETENTION = {
  healthMonths: 6,
  accountMonths: 12,
  participationYears: 3,
  paymentYears: 3,
  eventPracticalMonths: 6,
  declinedEnquiryMonths: 6,
  contactMonths: 12,
  emailRecordMonths: 12,
  workshopQuestionMonths: 12,
  /** For accounts deleted before the newer rules, which promised this. */
  deletedAccountMonths: 6,
  /** Longer than any backup is kept. */
  deletionListDays: 90,
  /** When deleted information has left every backup, including the copies Neon keeps. */
  backupDays: 90,
  liveChatDays: 30,
  dataDownloadDays: 30,
  firstWarningDays: 30,
  finalWarningDays: 7,
} as const;

/** Said the same way wherever someone is told what we keep. */
export const PAYMENT_RECORDS_KEPT = `We keep payment records on our website for ${RETENTION.paymentYears} years. Stripe, our payment provider, holds the full record for as long as tax law requires.`;
