// Bound chunked bodies as they arrive. Content-Length alone is not sufficient.
export async function boundedBody(req: Request, limit: number) {
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  let bytes = 0;
  const data = Buffer.alloc(limit);
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return data.subarray(0, bytes);
      if (bytes + chunk.value.byteLength > limit) {
        void reader.cancel().catch(() => {});
        return null;
      }
      data.set(chunk.value, bytes);
      bytes += chunk.value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}
