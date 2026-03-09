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

interface XTextBlockDecoration {
  html?: string;
  translationHtml?: string;
  translationText?: string;
}

export type XCanonicalBlock =
  | ({
      kind: "heading";
      level: 1 | 2 | 3;
      text: string;
    } & XTextBlockDecoration)
  | ({
      kind: "paragraph";
      text: string;
    } & XTextBlockDecoration)
  | {
      kind: "list";
      ordered: boolean;
      items: string[];
    }
  | ({
      kind: "quote";
      text: string;
    } & XTextBlockDecoration)
  | {
      kind: "code";
      text: string;
      language?: string;
      html?: string;
    }
  | {
      kind: "media";
      items: XMediaItem[];
    }
  | {
      kind: "embed-post";
      href: string;
      authorName?: string;
      authorHandle?: string;
      publishedTime?: string;
      text?: string;
      html?: string;
      mediaItems?: XMediaItem[];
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
