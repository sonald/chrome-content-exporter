export interface MediumCanonicalAuthor {
  name: string;
  profileUrl?: string;
  publishedTime?: string;
  readingTime?: string;
}

interface MediumTextDecoration {
  html?: string;
  translationHtml?: string;
  translationText?: string;
}

interface MediumCaptionDecoration {
  captionHtml?: string;
  captionText?: string;
  captionTranslationHtml?: string;
  captionTranslationText?: string;
}

export type MediumCanonicalBlock =
  | ({
      kind: "heading";
      level: 2 | 3 | 4;
      text: string;
    } & MediumTextDecoration)
  | ({
      kind: "paragraph";
      text: string;
    } & MediumTextDecoration)
  | ({
      kind: "quote";
      text: string;
    } & MediumTextDecoration)
  | {
      kind: "list";
      ordered: boolean;
      items: string[];
    }
  | {
      kind: "code";
      text: string;
      language?: string;
      html?: string;
    }
  | ({
      kind: "figure";
      src: string;
      alt?: string;
      href?: string;
    } & MediumCaptionDecoration)
  | {
      kind: "divider";
    }
  | {
      kind: "link-card";
      href: string;
      title?: string;
      text?: string;
      domain?: string;
    };

export interface MediumCanonicalDoc {
  sourceUrl: string;
  title: string;
  titleHtml?: string;
  titleTranslationHtml?: string;
  titleTranslationText?: string;
  subtitle?: string;
  subtitleHtml?: string;
  subtitleTranslationHtml?: string;
  subtitleTranslationText?: string;
  siteName: "Medium";
  author: MediumCanonicalAuthor;
  blocks: MediumCanonicalBlock[];
  warnings: string[];
}
