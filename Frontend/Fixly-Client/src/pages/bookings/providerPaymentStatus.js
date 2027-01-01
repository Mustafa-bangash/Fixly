export function providerPaymentStatus(payment) {
  const customer = payment?.confirmations.includes('CUSTOMER');
  const provider = payment?.confirmations.includes('PROVIDER');
  const settled = payment?.settled && payment.managed && payment.status === 'Paid' && customer && provider && !payment.concernOpen;
  const status = !payment ? null : payment.concernOpen ? 'Payment disagreement open'
    : !payment.managed ? 'Historical payment record'
      : settled ? 'Payment confirmed'
        : payment.proposal ? (payment.proposal.role === 'CUSTOMER' ? 'Review proposed amount' : 'Awaiting customer response')
          : provider && !customer ? 'Awaiting customer confirmation'
            : customer && !provider ? 'Confirmation required' : 'Confirmation pending';
  return { status, settled };
}
