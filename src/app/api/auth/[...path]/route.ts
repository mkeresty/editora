import type { NextRequest } from "next/server";

import { confirmPasswordReset } from "@/lib/auth/profile";
import { getAuth } from "@/lib/auth/server";

type Context = { params: Promise<{ path: string[] }> };

export function GET(request: NextRequest, context: Context) {
  return getAuth().handler().GET(request, context);
}

export async function POST(request: NextRequest, context: Context) {
  const path = (await context.params).path;
  if (
    path.length !== 2 ||
    path[0] !== "email-otp" ||
    path[1] !== "reset-password"
  ) {
    return getAuth().handler().POST(request, context);
  }
  const body = request.clone();
  const response = await getAuth().handler().POST(request, context);
  if (response.ok) {
    const result = await response
      .clone()
      .json()
      .catch(() => null);
    if (result?.success === true || result?.status === true) {
      const email = (await body.json().catch(() => null))?.email;
      if (typeof email === "string")
        await confirmPasswordReset(email.trim().toLowerCase());
    }
  }
  return response;
}

export function PUT(request: NextRequest, context: Context) {
  return getAuth().handler().PUT(request, context);
}

export function PATCH(request: NextRequest, context: Context) {
  return getAuth().handler().PATCH(request, context);
}

export function DELETE(request: NextRequest, context: Context) {
  return getAuth().handler().DELETE(request, context);
}
