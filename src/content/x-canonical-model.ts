export interface XCanonicalAuthor {
  name: string;
  handle?: string;
  avatarUrl?: string;
  verified?: boolean;
  publishedTime?: string;
}

export interface XMediaItem {
  type: "image" | "video-poster";
  src: string;
  alt?: string;
  href?: string;
}

export type XCanonicalBlock =
  | {
      kind: "heading";
      level: 1 | 2 | 3;
      text: string;
    }
  | {
      kind: "paragraph";
      text: string;
    }
  | {
      kind: "list";
      ordered: boolean;
      items: string[];
    }
  | {
      kind: "quote";
      text: string;
    }
  | {
      kind: "code";
      text: string;
    }
  | {
      kind: "media";
      items: XMediaItem[];
    }
  | {
      kind: "quote-card";
      href: string;
      title?: string;
      text?: string;
      authorName?: string;
      authorHandle?: string;
      imageUrl?: string;
    };

export interface XCanonicalDoc {
  sourceType: "status" | "article";
  sourceUrl: string;
  title: string;
  siteName: "X";
  author: XCanonicalAuthor;
  excerpt?: string;
  blocks: XCanonicalBlock[];
  warnings: string[];
}
