export interface PatentData {
  title?: string;
  titleKo?: string;
  abstract?: string;
  inventors?: string[];
  assignee?: string;
  filingDate?: string;
  publicationDate?: string;
  registrationDate?: string;
  claims?: string[];
  patentNumber?: string;
  applicationNumber?: string;
  registrationNumber?: string;
  legalStatus?: string;
  displayNumber?: string;
  searchType?: 'registration' | 'application';
  classifications?: string[];
  description?: string;
  representativeImage?: string;
  images?: string[];
  citationCount?: number;
  citedByCount?: number;
}

export interface RelatedPatent {
  patentId: string;
  title: string;
  assignee?: string;
  publicationDate?: string;
  snippet?: string;
  link?: string;
}

export interface FeatureFlags {
  pdfEnabled: boolean;
}

/** Generation metadata streamed by summarize-patent (see src/lib/summaryStream.ts). */
export interface SummaryGenerationMeta {
  applications?: { label: string; claimed_in_claims: boolean; source: "claims" | "abstract" | "description"; evidence: string }[];
  /** 원문에서 근거를 확인하지 못한 활용 용도(요약서 아래 참고 문구로만 표시) */
  unverifiedApplications?: string[];
  model?: string;
  cached?: boolean;
  generatedAt?: string;
  promptVersion?: string;
  marketFallback?: boolean;
}

export interface PatentSummaryProps {
  content: string;
  patentNumber: string;
  isStreaming: boolean;
  patentData?: PatentData | null;
  relatedPatents?: RelatedPatent[];
  onRelatedPatentClick?: (patentNumber: string) => void;
  onScoreReady?: (score: number) => void;
  featureFlags?: FeatureFlags;
  summaryMeta?: SummaryGenerationMeta | null;
}

export interface PatentIndices {
  innovationIndex: number;
  marketDominanceIndex: number;
  innovationFactors: {
    claimsCount: number;
    classificationsCount: number;
    descriptionLength: number;
    hasCitations: boolean;
  };
  marketFactors: {
    assigneeType: 'corporate' | 'individual' | 'research' | 'unknown';
    inventorsCount: number;
    ipcBreadth: number;
    citedByCount: number;
  };
}

export interface KeywordSearchResult {
  patentId: string;
  title: string;
  titleKo?: string;
  assignee?: string;
  publicationDate?: string;
  snippet?: string;
  thumbnail?: string;
  inventors?: string;
  applicationNumber?: string;
  registrationNumber?: string;
  /** 권리 종류: 생략 시 특허/실용신안, "trademark"면 상표 */
  ipType?: "trademark";
}
