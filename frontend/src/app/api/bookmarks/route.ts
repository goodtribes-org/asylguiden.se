import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isDocumentId, isSavedItemType, resolveLegacySavedItems } from "@/lib/saved-items";

// Saved items (#33): articles, guides and concepts, keyed on Strapi documentId.
// The middleware matcher excludes /api, so every handler checks the session
// itself, and the user id always comes from the session, never the request.
// Never log what a user saved (#33 finding C).

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await resolveLegacySavedItems(session.user.id);

  const items = await prisma.savedItem.findMany({
    where: { userId: session.user.id, documentId: { not: null } },
    select: { itemType: true, documentId: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({ items });
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const itemType = body?.itemType;
  const documentId = body?.documentId;
  if (!isSavedItemType(itemType) || !isDocumentId(documentId)) {
    return NextResponse.json({ error: "itemType and documentId required" }, { status: 400 });
  }

  const userId = session.user.id;
  const item = await prisma.savedItem.upsert({
    where: { userId_itemType_documentId: { userId, itemType, documentId } },
    create: { userId, itemType, documentId },
    update: {},
    select: { itemType: true, documentId: true, createdAt: true },
  });

  return NextResponse.json({ item }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const itemType = searchParams.get("itemType");
  const documentId = searchParams.get("documentId");
  if (!isSavedItemType(itemType) || !isDocumentId(documentId)) {
    return NextResponse.json({ error: "itemType and documentId required" }, { status: 400 });
  }

  const userId = session.user.id;
  const rows = await prisma.savedItem.findMany({
    where: { userId, itemType, documentId },
    select: { id: true },
  });
  const ids = rows.map((r) => r.id);
  // A row copied from Bookmark kept that row's id; remove the source too, so
  // an unsaved article does not linger in the legacy table until it is dropped.
  await prisma.$transaction([
    prisma.savedItem.deleteMany({ where: { userId, id: { in: ids } } }),
    prisma.bookmark.deleteMany({ where: { userId, id: { in: ids } } }),
  ]);

  return NextResponse.json({ success: true });
}
