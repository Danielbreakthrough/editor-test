// src/lib/tools.js
// Single source of truth for every tool on the site: what it's called,
// which backend route it calls, and what extra input (if any) it needs.
// Add a new tool here and it automatically gets a working page at /tool/[slug].

const RAW_CATEGORIES = [
  {
    name: "Convert",
    blurb: "Move a document between formats without losing its layout.",
    tools: [
      {
        slug: "office-to-pdf",
        label: "Word / Excel / PPT to PDF",
        short: "Office to PDF",
        description: "Turn any Office document into a clean, shareable PDF.",
        endpoint: "/convert/office-to-pdf",
      },
      {
        slug: "pdf-to-office",
        label: "PDF to Word / Excel / PPT",
        short: "PDF to Office",
        description: "Get an editable Office file back from a PDF.",
        endpoint: "/convert/pdf-to-office",
        extraField: {
          name: "target_format",
          label: "Convert to",
          type: "select",
          options: ["docx", "xlsx", "pptx"],
        },
      },
      {
        slug: "image-to-pdf",
        label: "Image to PDF",
        short: "Image to PDF",
        description: "Wrap photos and scans into a single PDF.",
        endpoint: "/convert/image-to-pdf",
        accept: "image/*",
      },
      {
        slug: "pdf-to-image",
        label: "PDF to Image",
        short: "PDF to Image",
        description: "Export crisp page images from a PDF.",
        endpoint: "/convert/pdf-to-image",
        extraField: {
          name: "image_format",
          label: "Image format",
          type: "select",
          options: ["png", "jpg"],
        },
      },
      {
        slug: "pdf-to-txt",
        label: "PDF to Text",
        short: "PDF to Text",
        description: "Pull the plain text out of any PDF.",
        endpoint: "/convert/pdf-to-txt",
      },
      {
        slug: "pdf-to-html",
        label: "PDF to HTML",
        short: "PDF to HTML",
        description: "Publish a PDF as a web page.",
        endpoint: "/convert/pdf-to-html",
      },
      {
        slug: "html-to-pdf",
        label: "HTML to PDF",
        short: "HTML to PDF",
        description: "Print a web page file into a tidy PDF.",
        endpoint: "/convert/html-to-pdf",
        accept: ".html",
      },
      {
        slug: "pdf-to-epub",
        label: "PDF to EPUB",
        short: "PDF to EPUB",
        description: "Make a PDF readable on e-readers.",
        endpoint: "/convert/pdf-to-epub",
      },
      {
        slug: "epub-to-pdf",
        label: "EPUB to PDF",
        short: "EPUB to PDF",
        description: "Turn an e-book back into a PDF.",
        endpoint: "/convert/epub-to-pdf",
        accept: ".epub",
      },
    ],
  },
  {
    name: "Organize",
    blurb: "Reshape a stack of pages into exactly the document you need.",
    tools: [
      {
        slug: "merge",
        label: "Merge PDF",
        short: "Merge",
        description: "Combine several PDFs into one file, in order.",
        endpoint: "/merge",
        multiple: true,
        minFiles: 2,
      },
      {
        slug: "split",
        label: "Split PDF",
        short: "Split",
        description: "Break a PDF into single pages, or pull out the pages you need.",
        endpoint: "/split",
        extraFields: [
          {
            name: "split_method",
            label: "How to split",
            type: "select",
            options: [
              { value: "individual", label: "Every page as its own file" },
              { value: "range", label: "Separate files for page ranges" },
              { value: "keep", label: "One file with only the pages I choose" },
            ],
          },
          {
            name: "ranges",
            label: "Pages",
            type: "text",
            placeholder: "e.g. 1-3, 5, 8-10",
            showWhen: { field: "split_method", values: ["range", "keep"] },
          },
        ],
      },
      {
  slug: "merge-images",
  label: "Merge Images",
  short: "Merge Images",
  description: "Combine two or more photos into one, stacked vertically or side by side.",
  endpoint: "/merge-images",
  multiple: true,
  minFiles: 2,
  accept: "image/*",
  extraField: {
    name: "direction",
    label: "Layout",
    type: "select",
    options: ["vertical", "horizontal"],
    defaultValue: "vertical",
  },
      }
    ],
  },
  {
    name: "Optimize",
    blurb: "Shrink, sharpen and read documents you already have.",
    tools: [
      {
        slug: "compress-pdf",
        label: "Compress PDF",
        short: "Compress PDF",
        description: "Cut file size while keeping pages readable.",
        endpoint: "/compress",
        extraField: {
          name: "quality",
          label: "Quality",
          type: "select",
          options: ["low", "medium", "high"],
        },
      },
      {
        slug: "compress-image",
        label: "Compress Image",
        short: "Compress Image",
        description: "Make photos lighter for email and upload.",
        endpoint: "/compress/image",
        accept: "image/*",
        extraField: { name: "quality", label: "Quality (1-95)", type: "number", defaultValue: 60, min: 1, max: 95 },
      },
      {
        slug: "compress-video",
        label: "Compress Video",
        short: "Compress Video",
        description: "Reduce a video down to a sendable size.",
        endpoint: "/compress/video",
        accept: "video/*",
        extraField: {
          name: "quality",
          label: "Quality",
          type: "select",
          options: ["low", "medium", "high"],
        },
      },
      {
        slug: "pdf-ocr",
        label: "PDF OCR (make searchable)",
        short: "PDF OCR",
        description: "Add a searchable text layer to scans.",
        endpoint: "/ocr/pdf-ocr",
      },
      {
        slug: "scan-to-pdf",
        label: "Scan to PDF",
        short: "Scan to PDF",
        description: "Turn phone photos into a clean scan.",
        endpoint: "/ocr/scan-to-pdf",
        multiple: true,
        accept: "image/*",
      },
      {
        slug: "image-to-text",
        label: "Image to Text",
        short: "Image to Text",
        description: "Read the words out of any picture.",
        endpoint: "/ocr/image-to-text",
        accept: "image/*",
        resultType: "text",
      },
      {
        slug: "qr-code",
        label: "Create QR Code",
        short: "QR Code",
        description: "Generate a QR code from a link or text.",
        endpoint: "/tools/qr-code",
        noFile: true,
        extraField: { name: "data", label: "Text or link", type: "text", placeholder: "https://example.com" },
      },
    ],
  },
  {
    name: "Create",
    blurb: "Build a polished career document from your details.",
    tools: [
      {
        slug: "cv-builder",
        label: "CV Builder",
        short: "CV Builder",
        description: "Create a polished, tailored CV and preview it before downloading.",
        custom: true,
      },
    ],
  },
  {
    name: "Edit",
    blurb: "Hands-on workspaces for marking up and signing documents.",
    tools: [
      {
        slug: "watermark",
        label: "Add Watermark",
        short: "Watermark",
        description: "Place and position a watermark visually.",
        endpoint: "/edit/watermark",
        custom: true,
        extraField: { name: "text", label: "Watermark text", type: "text" },
      },
      {
        slug: "edit-pdf",
        label: "Edit PDF",
        short: "Edit PDF",
        description: "Change existing text, add text and images.",
        custom: true,
      },
      {
        slug: "sign-pdf",
        label: "Sign PDF",
        short: "Sign PDF",
        description: "Draw or type a signature and drop it in place.",
        custom: true,
      },
    ],
  },
];

// Sensible file-type limits so people get told up front, not after an upload fails.
const PDF_ONLY = { accept: ".pdf,application/pdf", hint: "PDF files only" };
const IMAGES = { accept: "image/*", hint: "Images — JPG, PNG, WebP and more" };

const TOOL_DEFAULTS = {
  "office-to-pdf": {
    accept: ".doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.rtf,.txt,.csv",
    hint: "Word, Excel, PowerPoint, OpenDocument, RTF, TXT or CSV",
  },
  "pdf-to-office": PDF_ONLY,
  "pdf-to-image": PDF_ONLY,
  "pdf-to-txt": PDF_ONLY,
  "pdf-to-html": PDF_ONLY,
  "pdf-to-epub": PDF_ONLY,
  "html-to-pdf": { hint: "An .html file" },
  "epub-to-pdf": { hint: "An .epub e-book" },
  merge: { ...PDF_ONLY, hint: "Two or more PDF files, merged in the order shown" },
  split: PDF_ONLY,
  "merge-images": { ...IMAGES, accept: ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp", hint: "Two or more JPG, PNG or WebP images" },
  "compress-pdf": PDF_ONLY,
  "compress-image": IMAGES,
  "compress-video": { hint: "MP4, MOV, MKV, AVI or WebM" },
  "pdf-ocr": PDF_ONLY,
  "scan-to-pdf": IMAGES,
  "image-to-text": IMAGES,
  "image-to-pdf": IMAGES,
};

export const TOOL_CATEGORIES = RAW_CATEGORIES.map((category) => ({
  ...category,
  tools: category.tools.map((tool) => ({ ...(TOOL_DEFAULTS[tool.slug] || {}), ...tool })),
}));

export const ALL_TOOLS = TOOL_CATEGORIES.flatMap((c) =>
  c.tools.map((t) => ({ ...t, category: c.name })),
);

export function findTool(slug) {
  return ALL_TOOLS.find((t) => t.slug === slug) || null;
}
