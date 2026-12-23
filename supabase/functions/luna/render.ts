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

export interface PdfJob {
  title: string;
  date: string;
  sections: { heading: string; lines: string[] }[];
  /** 標註圖網址，每張一頁 */
  images: string[];
}

/** 產生檔案並回傳公開網址 */
export interface Renderer {
  annotate: (job: AnnotateJob, image: Uint8Array, mediaType: string) => Promise<string>;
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
      await res.body?.cancel();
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
    pdf: (job) => call("luna-pdf", " PDF ", () => JSON.stringify(job)),
  };
}
