type MikeApi = typeof import("@/app/lib/mikeApi");

export type ProjectStyleDraftApi = Pick<MikeApi,
    | "createProjectStyleDraft"
    | "createProjectStyleDraftV1"
    | "getProjectStyleDraft"
    | "getProjectStyleDraftV1"
    | "listProjectStyleDraftProfileSets"
    | "listProjectStyleDraftV1Runs"
    | "listProjectStyleDrafts"
    | "retryProjectStyleDraftV1"
    | "selectProjectStyleDraftV1Variant"
>;
