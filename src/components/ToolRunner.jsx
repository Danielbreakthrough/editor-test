"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ArrowLeft, Loader2, Play, ShieldCheck } from "lucide-react";
import { AppShell, PageHeader } from "@/components/AppShell";
import UploadBox from "@/components/UploadBox";
import { postFormAndGetBlob, postFormAndGetJson } from "@/lib/api";
import { usePendingFiles } from "@/context/FileContext";

/** Tools can declare one `extraField` or several `extraFields`. */
function fieldsOf(tool) {
  if (tool.extraFields) return tool.extraFields;
  return tool.extraField ? [tool.extraField] : [];
}

/** Options may be plain strings or { value, label }. */
function normaliseOptions(options = []) {
  return options.map((option) =>
    typeof option === "string" ? { value: option, label: option } : option,
  );
}

function initialValues(fields) {
  const values = {};
  for (const field of fields) {
    if (field.defaultValue !== undefined) values[field.name] = field.defaultValue;
    else if (field.type === "select") values[field.name] = normaliseOptions(field.options)[0]?.value ?? "";
    else values[field.name] = "";
  }
  return values;
}

function isVisible(field, values) {
  if (!field.showWhen) return true;
  return field.showWhen.values.includes(values[field.showWhen.field]);
}

/** Does `file` satisfy an <input accept> style string like ".pdf,image/*"? */
function matchesAccept(file, accept) {
  if (!accept) return true;
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  return accept
    .split(",")
    .map((rule) => rule.trim().toLowerCase())
    .filter(Boolean)
    .some((rule) => {
      if (rule.startsWith(".")) return name.endsWith(rule);
      if (rule.endsWith("/*")) return type.startsWith(rule.slice(0, -1));
      return type === rule;
    });
}

export default function ToolRunner({ tool }) {
  const router = useRouter();
  const { pendingFiles, setPendingFiles, setResult } = usePendingFiles();

  const fields = useMemo(() => fieldsOf(tool), [tool]);
  const [values, setValues] = useState(() => initialValues(fields));
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);

  function setValue(name, value) {
    setValues((current) => ({ ...current, [name]: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (loading) return;
    setStatus(null);

    if (!tool.noFile) {
      if (pendingFiles.length === 0) {
        setStatus({ type: "error", message: "Please choose a file first." });
        return;
      }
      const wrong = pendingFiles.find((file) => !matchesAccept(file, tool.accept));
      if (wrong) {
        setStatus({
          type: "error",
          message: `“${wrong.name}” isn't the right kind of file for this tool. ${tool.hint || ""} Remove it and choose another.`.trim(),
        });
        return;
      }
      if (tool.multiple && tool.minFiles && pendingFiles.length < tool.minFiles) {
        setStatus({ type: "error", message: `Add at least ${tool.minFiles} files.` });
        return;
      }
    }

    for (const field of fields) {
      if (isVisible(field, values) && field.type === "text" && !String(values[field.name]).trim()) {
        setStatus({ type: "error", message: `Please fill in “${field.label}”.` });
        return;
      }
    }

    setLoading(true);
    try {
      const formData = new FormData();

      if (!tool.noFile) {
        if (tool.multiple) pendingFiles.forEach((file) => formData.append("files", file));
        else formData.append("file", pendingFiles[0]);
      }

      for (const field of fields) {
        if (isVisible(field, values)) formData.append(field.name, String(values[field.name]).trim());
      }

      if (tool.resultType === "text") {
        const data = await postFormAndGetJson(tool.endpoint, formData);
        setResult({ text: data.text || "(no text found)", toolLabel: tool.label, toolSlug: tool.slug });
      } else {
        const { blob, filename, contentType } = await postFormAndGetBlob(tool.endpoint, formData);
        setResult({
          blob,
          url: window.URL.createObjectURL(blob),
          filename,
          contentType,
          toolLabel: tool.label,
          toolSlug: tool.slug,
        });
      }

      router.push("/preview");
    } catch (error) {
      setStatus({ type: "error", message: error.message });
    } finally {
      setLoading(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
        <Link
          href="/"
          className="mb-6 inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" /> All tools
        </Link>

        <PageHeader eyebrow={tool.category} title={tool.label} description={tool.description} />

        <form onSubmit={handleSubmit} className="mt-8 space-y-6" noValidate>
          {!tool.noFile && (
            <UploadBox
              files={pendingFiles}
              onFilesSelected={setPendingFiles}
              multiple={Boolean(tool.multiple)}
              accept={tool.accept}
              hint={tool.hint}
            />
          )}

          {fields.some((field) => isVisible(field, values)) && (
            <div className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-soft">
              {fields.map((field) =>
                isVisible(field, values) ? (
                  <div className="field mb-0" key={field.name}>
                    <label htmlFor={`field-${field.name}`}>{field.label}</label>
                    {field.type === "select" ? (
                      <select
                        id={`field-${field.name}`}
                        value={values[field.name]}
                        onChange={(e) => setValue(field.name, e.target.value)}
                      >
                        {normaliseOptions(field.options).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`field-${field.name}`}
                        type={field.type}
                        value={values[field.name]}
                        min={field.min}
                        max={field.max}
                        placeholder={field.placeholder}
                        onChange={(e) => setValue(field.name, e.target.value)}
                      />
                    )}
                  </div>
                ) : null,
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-soft">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <ShieldCheck className="size-4 text-primary" />
              You&apos;ll see a preview before anything downloads.
            </p>
            <button className="primary-button min-w-40" type="submit" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Processing…
                </>
              ) : (
                <>
                  <Play className="size-4" /> Run tool
                </>
              )}
            </button>
          </div>
        </form>

        {status && (
          <p role="alert" className={`status-message ${status.type}`}>
            {status.message}
          </p>
        )}
      </div>
    </AppShell>
  );
}
