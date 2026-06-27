import fs from "fs";
import path from "path";
import { NextResponse } from "next/server";
import { getVideoDir } from "@/lib/paths";

export const runtime = "nodejs";

const MIME_TYPES: Record<string, string> = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
};

type RouteContext = {
  params: Promise<{ id: string; path: string[] }>;
};

export async function GET(_request: Request, context: RouteContext) {
  const { id, path: segments } = await context.params;
  const relativePath = segments.join("/");
  const baseDir = path.resolve(getVideoDir(id));
  const filePath = path.resolve(baseDir, relativePath);

  if (!filePath.startsWith(baseDir + path.sep) && filePath !== baseDir) {
    return NextResponse.json({ error: "Invalid path" }, { status: 400 });
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
  const body = await fs.promises.readFile(filePath);

  return new NextResponse(body, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": ext === ".m3u8" ? "no-cache" : "public, max-age=31536000, immutable",
    },
  });
}
