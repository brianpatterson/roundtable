// The support module's English catalog, the `support` namespace (ADR-0100, ADR-0102): every word the
// module shows, read with `useTranslation('support')`. Conventions are in CLAUDE.md's rule 12.
export const en = {
  reportProblem: {
    // The dialog's title, and the button that opens it on the signed-out pages.
    title: 'Report a problem',
    description:
      'Tell us what went wrong, in a few words. What you write, and the recent errors we attach, stay private: only the people who run Roundtable and the AI assistant that helps them fix bugs read them.',
    sentDescription: 'Thanks: your report reached us.',
    sent: 'Report {{id}}. Quote it if you write to us about this.',
    whatWentWrong: 'What went wrong?',
    // `{{max}}` is a limit, always above one, formatted by the caller: no plural.
    descriptionHint: 'Up to {{max}} characters',
    replyEmail: 'Reply email',
    replyEmailHint: "Optional: only if you'd like an answer",
    close: 'Close',
    cancel: 'Cancel',
    send: 'Send report',
  },
};
