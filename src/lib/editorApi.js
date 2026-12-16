// Calls for the PDF editor's server-side engine (see api/routes/editor.py).
import { apiFetch, parseJson, postFormAndGetJson, readError } from "./api";

export function openSession(file) {
  const form = new FormData();
  form.append("file", file, file.name || "document.pdf");
  return postFormAndGetJson("/editor/sessions", form);
}

export async function getAnalysis(sessionId, pageIndex, version, clip) {
  const query = new URLSearchParams({ version: String(version) });
  if (clip) query.set("clip", clip.map((v) => v.toFixed(2)).join(","));
  return parseJson(await apiFetch(`/editor/sessions/${sessionId}/pages/${pageIndex}/analysis?${query}`));
}

export async function applyOps(sessionId, baseVersion, ops) {
  return parseJson(
    await apiFetch(`/editor/sessions/${sessionId}/ops`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base_version: baseVersion, ops }),
    }),
  );
}

export async function getVersionBlob(sessionId, version) {
  const response = await apiFetch(`/editor/sessions/${sessionId}/file?version=${version}`);
  if (!response.ok) throw await readError(response);
  return response.blob();
}

export function closeSession(sessionId) {
  // Best effort: idle sessions are also swept by the server.
  apiFetch(`/editor/sessions/${sessionId}`, { method: "DELETE", keepalive: true }).catch(() => {});
}
