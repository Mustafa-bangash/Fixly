export function brevoRequest(path, { method = 'GET', body, apiKey = process.env.BREVO_API_KEY } = {}) {
  return fetch('https://api.brevo.com/v3' + path, {
    method,
    headers: { accept: 'application/json', 'api-key': apiKey, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000),
  });
}
