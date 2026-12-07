"use client";

import { useTranslations } from "next-intl";
import { Bookmark, BookmarkCheck } from "lucide-react";
import { useBookmarks } from "@/hooks/useBookmarks";
import { Button } from "@/components/ui/Button";
import type { SavedItem } from "@/types";

interface BookmarkButtonProps {
  /** Strapi documentId — stable across locales and environments (#33). */
  documentId: string;
  itemType?: SavedItem["itemType"];
}

export function BookmarkButton({ documentId, itemType = "article" }: BookmarkButtonProps) {
  const t = useTranslations("article");
  // Signed-in state comes from the API answering, not useSession: the app has
  // no SessionProvider.
  const { signedIn, isBookmarked, toggleBookmark } = useBookmarks();

  if (!signedIn) return null;

  const bookmarked = isBookmarked(itemType, documentId);

  return (
    <Button
      variant={bookmarked ? "primary" : "outline"}
      size="sm"
      onClick={() => toggleBookmark(itemType, documentId)}
      className="gap-1.5"
    >
      {bookmarked ? (
        <>
          <BookmarkCheck aria-hidden="true" className="h-4 w-4" />
          {t("bookmarked")}
        </>
      ) : (
        <>
          <Bookmark aria-hidden="true" className="h-4 w-4" />
          {t("bookmark")}
        </>
      )}
    </Button>
  );
}
