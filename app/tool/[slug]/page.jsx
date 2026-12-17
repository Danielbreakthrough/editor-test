import { notFound } from "next/navigation";
import ToolRouteClient from "@/components/ToolRouteClient";
import { findTool } from "@/lib/tools";

export default async function ToolPage({ params }) {
  const { slug } = await params;
  const tool = findTool(slug);

  if (!tool) notFound();

  return <ToolRouteClient tool={tool} />;
}
