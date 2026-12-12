export async function readPayload(response: Response, fallbackMessage = '操作失败') {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error(`${fallbackMessage}（HTTP ${response.status}）`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`${fallbackMessage}（HTTP ${response.status}）`);
  }
  if (!response.ok) throw new Error(payload.errors?.join('；') || payload.error || fallbackMessage);
  return payload;
}
