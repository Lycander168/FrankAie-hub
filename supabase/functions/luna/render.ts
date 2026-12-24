export interface Mark {
  box: [number, number, number, number];
  text: string;
  kind: "fix" | "confirm";
}

export interface AnnotateJob {
  title: string;
  width: number;
  height: number;
  marks: Mark[];
}

/** 欄位說明見 luna-render/mockup.ts */
export interface MockupJob {
  aspect: string;
  theme: string;
  textArea: string;
  picture: string;
  headline?: string;
  subhead?: string;
  tags: string[];
  blocks: { kind: string; items: { label: string; value: string }[] }[];
  footnote?: string;
  callouts: { at: [number, number]; text: string }[];
  hasBase: boolean;
  sizes: { width: number; height: number }[];
  mark: string;
}

export interface Picture {
  bytes: Uint8Array;
  mediaType: string;
}

export interface PdfJob {
  title: string;
  date: string;
  sections: { heading: string; lines: string[] }[];
  /** 標註圖與模擬圖網址，每張一頁 */
  images: string[];
}

/** 產生檔案並回傳公開網址 */
export interface Renderer {
  annotate: (job: AnnotateJob, image: Uint8Array, mediaType: string) => Promise<string>;
  mockup: (job: MockupJob, pictures: Picture[]) => Promise<string>;
  pdf: (job: PdfJob) => Promise<string>;
}

export function remoteRenderer(supabaseUrl: string, serviceKey: string): Renderer {
  const call = async (name: string, what: string, body: () => BodyInit): Promise<string> => {
    let status = 0;
    // 繪圖函式可能因 CPU 額度用盡被回收，換一個實例再試一次
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`${supabaseUrl}/functions/v1/${name}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceKey}` },
        body: body(),
        signal: AbortSignal.timeout(25_000),
      });
      if (res.ok) return (await res.json()).url;
      status = res.status;
      const reason = await res.text();
      if (status === 422) throw new Error(reason); // 內容排不下，重試沒有用
    }
    throw new Error(`${what}產生失敗（${status}）`);
  };
  return {
    annotate: (job, image, mediaType) =>
      call("luna-render", "標註圖", () => {
        const form = new FormData();
        form.set("job", JSON.stringify(job));
        form.set("image", new Blob([new Uint8Array(image)], { type: mediaType }), "image");
        return form;
      }),
    mockup: (job, pictures) =>
      call("luna-render", "模擬圖", () => {
        const form = new FormData();
        form.set("mockup", JSON.stringify(job));
        for (const p of pictures) form.append("image", new Blob([new Uint8Array(p.bytes)], { type: p.mediaType }), "image");
        return form;
      }),
    pdf: (job) => call("luna-pdf", " PDF ", () => JSON.stringify(job)),
  };
}
