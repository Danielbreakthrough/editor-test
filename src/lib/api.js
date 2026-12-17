// src/lib/api.js
// Every backend call in this project goes through here.
// The backend URL lives in NEXT_PUBLIC_API_BASE_URL (see .env.example).

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL || "/api").replace(/\/$/, "");

const DEFAULT_ERROR = "Something went wrong. Please try again.";

export function apiUrl(path) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

/** fetch() that turns network failures into a message people can act on. */
export async function apiFetch(path, options = {}) {
  try {
    return await fetch(apiUrl(path), { credentials: "include", ...options });
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
}

/** Read the best error message out of a failed response. */
export async function readError(response) {
  let message = DEFAULT_ERROR;
  try {
    const data = await response.json();
    const detail = data.message || data.detail;
    if (typeof detail === "string" && detail) message = detail;
  } catch {
    if (response.status === 413) message = "That file is too large.";
    else if (response.status === 429) message = "Too many requests. Please wait a moment and try again.";
    else if (response.status >= 500) message = "The server had a problem. Please try again.";
  }
  const error = new Error(message);
  error.status = response.status;
  return error;
}

/** Pull the file name out of a Content-Disposition header (handles filename*= and filename=). */
export function filenameFrom(response, fallback = "download") {
  const disposition = response.headers.get("Content-Disposition") || "";

  const encoded = disposition.match(/filename\*=(?:UTF-8|utf-8)''([^;]+)/);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      /* fall through */
    }
  }

  const plain = disposition.match(/filename="?([^";]+)"?/);
  return plain ? plain[1].trim() : fallback;
}

/** Send a file (or files) and get the resulting file back as a blob + name. */
export async function postFormAndGetBlob(path, formData) {
  const response = await apiFetch(path, { method: "POST", body: formData });
  if (!response.ok) throw await readError(response);

  const blob = await response.blob();
  return { blob, filename: filenameFrom(response), contentType: blob.type };
}

/** Send a file (or files) to the backend and trigger a browser download. */
export async function postFormAndDownload(path, formData) {
  const { blob, filename } = await postFormAndGetBlob(path, formData);
  saveBlob(blob, filename);
}

/** Trigger a browser download for a blob we already hold. */
export function saveBlob(blob, filename = "download") {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before releasing the URL.
  setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

export async function parseJson(response) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    /* non-JSON body */
  }
  if (!response.ok) {
    const detail = data && (data.message || data.detail);
    const error = new Error(typeof detail === "string" && detail ? detail : DEFAULT_ERROR);
    error.status = response.status;
    throw error;
  }
  return data ?? {};
}

/** Send a file/form and get back JSON (used for things like image-to-text). */
export async function postFormAndGetJson(path, formData) {
  return parseJson(await apiFetch(path, { method: "POST", body: formData }));
}

/** Plain JSON POST. */
export async function postJson(path, payload, token) {
  return parseJson(
    await apiFetch(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    }),
  );
}

/** Form-encoded POST (auth register/login, which the backend expects as Form fields). */
export async function postForm(path, fields, token) {
  const formData = new FormData();
  Object.entries(fields).forEach(([key, value]) => formData.append(key, value));
  return parseJson(
    await apiFetch(path, {
      method: "POST",
      body: formData,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }),
  );
}
