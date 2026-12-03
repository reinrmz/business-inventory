import { NextRequest, NextResponse } from "next/server";
import { seedDemoBusinessData } from "../../../../../prisma/seed-demo";

// The reset replays ~4 months of demo activity through the real sale/return
// functions - a few hundred round trips to Turso, so allow more than the
// default function time.
export const maxDuration = 60;

// Triggered by Vercel Cron (see vercel.json). Protected by CRON_SECRET so
// it can't be publicly triggered by anyone hitting the URL.
export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization");
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const businessId = await seedDemoBusinessData();
  return NextResponse.json({ ok: true, businessId });
}
