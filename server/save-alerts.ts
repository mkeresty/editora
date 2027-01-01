// Send only fixed strings. Never send the room identifier, storage error,
// webhook URL or content. Track retries by room so another writer's save
// cannot clear a still-pending incident.
export function saveAlerts(destination?: string, request = fetch) {
  if (!destination) return;
  let url: URL;
  try {
    url = new URL(destination);
    if (url.protocol !== "https:" || url.username || url.password)
      throw Error();
  } catch {
    console.error(JSON.stringify({ event: "save_alert_invalid_destination" }));
    return;
  }
  const pending = new Set<string>();
  let delivery = Promise.resolve();
  function send(recovered: boolean) {
    const text = recovered
      ? "Editora recovery: all affected rooms have saved successfully."
      : "Editora alert: a collaborative save failed. Check room storage and pending retries.";
    // Serialize the two edges without delaying edits or storage retries.
    delivery = delivery.then(async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await request(url, {
            method: "POST",
            body: JSON.stringify({ text }),
            headers: { "content-type": "application/json" },
            redirect: "error",
            signal: AbortSignal.timeout(4000),
          });
          await response.body?.cancel();
          if (response.ok) return;
          if (response.status < 500 && response.status !== 429) break;
        } catch {
          // Never log URLs or exception details from an external endpoint.
        }
        if (attempt < 2)
          await new Promise((resolve) =>
            setTimeout(resolve, 1000 * (attempt + 1)),
          );
      }
      console.error(
        JSON.stringify({ event: "save_alert_delivery_failed", recovered }),
      );
    });
  }
  return {
    failed(room: string) {
      if (!pending.size) send(false);
      pending.add(room);
    },
    saved(room: string) {
      if (pending.delete(room) && !pending.size) send(true);
    },
  };
}
