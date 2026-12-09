export const formatPKR = value => {
  const [whole, fraction = '00'] = value.split('.');
  return `PKR ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction.padEnd(2, '0')}`;
};

export const formatPaymentDate = value => value
  ? new Date(value).toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', year: 'numeric', month: 'short', day: 'numeric' })
  : '—';
