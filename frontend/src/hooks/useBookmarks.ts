"use client";

import { useState, useEffect, useCallback } from "react";
import type { SavedItem } from "@/types";

type ItemType = SavedItem["itemType"];

/**
 * The signed-in user's saved items (#33), keyed on Strapi documentId.
 * `signedIn` is false until /api/bookmarks answers with a session.
 */
export function useBookmarks() {
  const [items, setItems] = useState<SavedItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);

  const fetchItems = useCallback(async () => {
    try {
      const res = await fetch("/api/bookmarks", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setItems(data.items);
        setSignedIn(true);
      }
    } catch {
      // Not logged in or error
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  const isBookmarked = useCallback(
    (itemType: ItemType, documentId: string) =>
      items.some((b) => b.itemType === itemType && b.documentId === documentId),
    [items]
  );

  const toggleBookmark = useCallback(
    async (itemType: ItemType, documentId: string) => {
      if (isBookmarked(itemType, documentId)) {
        const params = new URLSearchParams({ itemType, documentId });
        const res = await fetch(`/api/bookmarks?${params}`, { method: "DELETE" });
        if (res.ok) {
          setItems((prev) => prev.filter((b) => !(b.itemType === itemType && b.documentId === documentId)));
        }
      } else {
        const res = await fetch("/api/bookmarks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemType, documentId }),
        });
        if (res.ok) {
          const data = await res.json();
          setItems((prev) => [...prev, data.item]);
        }
      }
    },
    [isBookmarked]
  );

  return { items, isLoading, signedIn, isBookmarked, toggleBookmark };
}
