export interface SearchResultPaper {
  paperId: string;
  title: string;
  abstract?: string;
  year?: number;
  authors: string[];
  doi?: string;
  url?: string;
  citationCount?: number;
}
