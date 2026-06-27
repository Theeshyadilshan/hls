import { NextResponse } from "next/server";
import { createVideoFromUpload, getVideos, toPublicVideo } from "@/lib/videos";

export const runtime = "nodejs";

export async function GET() {
  const videos = getVideos().map(toPublicVideo);
  return NextResponse.json({ videos });
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "A video file is required" }, { status: 400 });
    }

    if (!file.type.startsWith("video/")) {
      return NextResponse.json(
        { error: "Only video files are supported" },
        { status: 400 },
      );
    }

    const video = await createVideoFromUpload(file);
    return NextResponse.json({ video: toPublicVideo(video) }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upload failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
