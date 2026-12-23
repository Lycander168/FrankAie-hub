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

/** 產生標註圖並回傳公開網址 */
export type Annotate = (job: AnnotateJob, image: Uint8Array, mediaType: string) => Promise<string>;

export function remoteAnnotate(supabaseUrl: string, serviceKey: string): Annotate {
  return async (job, image, mediaType) => {
    let status = 0;
    // 繪圖函式可能因 CPU 額度用盡被回收，換一個實例再試一次
    for (let attempt = 0; attempt < 2; attempt++) {
      const form = new FormData();
      form.set("job", JSON.stringify(job));
      form.set("image", new Blob([new Uint8Array(image)], { type: mediaType }), "image");
      const res = await fetch(`${supabaseUrl}/functions/v1/luna-render`, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceKey}` },
        body: form,
        signal: AbortSignal.timeout(25_000),
      });
      if (res.ok) return (await res.json()).url;
      status = res.status;
      await res.body?.cancel();
    }
    throw new Error(`標註圖產生失敗（${status}）`);
  };
}
