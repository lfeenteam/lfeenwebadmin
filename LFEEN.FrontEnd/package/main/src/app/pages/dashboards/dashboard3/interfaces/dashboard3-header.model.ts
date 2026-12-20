export type D3HeaderType = 'ceo' | 'page';

export interface D3RouteHeaderData {
  header?: D3HeaderType;
  titleKey?: string;
  breadcrumbKey?: string;
  breadcrumbRoute?: string;
  /** BUG-4392: the breadcrumb returns to its list with the filters the list last had (list-query-memory). */
  breadcrumbKeepListQuery?: boolean;
  showLive?: boolean;
  showDate?: boolean;
  showBack?: boolean;
  statusBadge?: { text: string; color: string };
  actionButton?: { text: string; icon?: string; color?: string; action: string };
}
