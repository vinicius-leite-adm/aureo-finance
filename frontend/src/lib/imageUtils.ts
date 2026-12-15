/**
 * Redimensiona e comprime imagens selecionadas do celular ou computador
 * para Data URL JPEG leve (ideal para salvar direto no PostgreSQL e cache offline).
 */
export async function compressImageFileToDataUrl(file: File, maxDim = 900, quality = 0.78): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Selecione um arquivo de imagem válido (JPG, PNG ou WebP).");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Não foi possível carregar esta imagem."));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || maxDim) * scale));
    const height = Math.max(1, Math.round((img.height || maxDim) * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Contexto gráfico indisponível no navegador.");
    }
    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length > 380_000) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.58);
    }
    if (dataUrl.length > 450_000) {
      throw new Error("Imagem muito pesada mesmo após compressão. Escolha uma foto menor.");
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
