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
  liveChatDays: 30,
  dataDownloadDays: 30,
  firstWarningDays: 30,
  finalWarningDays: 7,
} as const;

/** Said the same way wherever someone is told about the separate record. */
export const CLEARANCE_RECORD_KEPT = `If you've taken part in exercise with us, we keep a separate record of the health answers you gave, the terms you accepted and our decision about you taking part, in case of a claim. We delete each record ${RETENTION.participationYears} years after that activity or coaching ended.`;
