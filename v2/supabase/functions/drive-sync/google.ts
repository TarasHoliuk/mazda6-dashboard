export const scope = "https://www.googleapis.com/auth/drive.file";
export async function tokens(
  client_id: string,
  client_secret: string,
  grant: Record<string, string>,
) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id, client_secret, ...grant }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("grant");
  const body = await response.json();
  if (!body.access_token || !body.scope?.split(" ").includes(scope))
    throw new Error("scope");
  return body;
}

export type BackupTarget = {
  write: (id: string, name: string, content: string) => Promise<void>;
};
export function googleDrive(token: string, space: string): BackupTarget {
  const api = "https://www.googleapis.com/drive/v3/files";
  async function request(url: string, init: RequestInit = {}) {
    const res = await fetch(url, {
      ...init,
      headers: { Authorization: "Bearer " + token, ...init.headers },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error("drive");
    return await res.json();
  }
  // Only reuse app-managed private objects for this account, never match by filename.
  async function find(key: string, parent?: string) {
    const q =
      "trashed=false and appProperties has { key='vidmitka' and value='" +
      space +
      "-" +
      key +
      "' }" +
      (parent
        ? " and '" + parent + "' in parents"
        : " and mimeType='application/vnd.google-apps.folder' and 'root' in parents");
    const { files, nextPageToken, incompleteSearch } = await request(
      api +
        "?" +
        new URLSearchParams({
          q,
          fields: "nextPageToken,incompleteSearch,files(id,shared,ownedByMe)",
          spaces: "drive",
        }),
    );
    if (
      nextPageToken ||
      incompleteSearch ||
      files.some(
        (x: { shared: boolean; ownedByMe: boolean }) =>
          x.shared !== false || !x.ownedByMe,
      ) ||
      files.length > 1
    )
      throw new Error("unsafe destination");
    return files[0]?.id;
  }
  let folder: string;
  return {
    async write(id, name, content) {
      folder ||=
        (await find("folder")) ||
        (
          await request(api, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Відмітка",
              mimeType: "application/vnd.google-apps.folder",
              appProperties: { vidmitka: space + "-folder" },
            }),
          })
        ).id;
      if (!folder) throw new Error("folder");
      const file = await find(id, folder);
      const boundary = "vidmitka" + crypto.randomUUID();
      const metadata = {
        name: name + "-" + id.slice(0, 8) + ".csv",
        mimeType: "text/csv",
        ...(!file
          ? { parents: [folder], appProperties: { vidmitka: space + "-" + id } }
          : {}),
      };
      await request(
        "https://www.googleapis.com/upload/drive/v3/files" +
          (file ? "/" + file : "") +
          "?uploadType=multipart",
        {
          method: file ? "PATCH" : "POST",
          headers: {
            "Content-Type": "multipart/related; boundary=" + boundary,
          },
          body: [
            "--" + boundary,
            "Content-Type: application/json; charset=UTF-8",
            "",
            JSON.stringify(metadata),
            "--" + boundary,
            "Content-Type: text/csv; charset=UTF-8",
            "",
            content,
            "--" + boundary + "--",
            "",
          ].join("\r\n"),
        },
      );
    },
  };
}
