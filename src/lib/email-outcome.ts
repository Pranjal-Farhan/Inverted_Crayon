/**
 * What to tell the admin about the email to the customer — in words, whatever became of it. `email` is the
 * outcome a notification reports (SENT, FAILED, NOT_SENT, SKIPPED or nothing); `canEmail` is whether the
 * order has an address to write to. Client-safe, shared by the order page and the Sales page.
 */
export function emailSentence(email: string | undefined, canEmail: boolean): string {
  switch (email) {
    case "SENT":
      return " The customer was emailed.";
    case "FAILED":
      return " The email to the customer could not be sent — see “Emails to the customer” on the order page for why.";
    case "NOT_SENT":
      return " No email went out — that message is switched off, or the customer has no valid email address.";
    default:
      return canEmail ? " The customer was not emailed." : " No email went out — there is no email address on this order.";
  }
}
