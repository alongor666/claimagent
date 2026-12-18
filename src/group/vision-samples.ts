import { crc32, deflateSync } from "node:zlib";

// 与网页演练采用相同的车损示意：黄色折线标记受损区，第二张有覆盖受损区的白色反光。
function samplePng(sample: "clear" | "glare" | "panorama"): string {
  const panorama = sample === "panorama";
  const width = panorama ? 480 : 360;
  const height = 240;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = x >= 55 && x < 305 && y >= 60 && y < 170;
      const border = inside && (x <= 56 || x >= 303 || y <= 61 || y >= 168);
      const line = (x >= 105 && x <= 155 && Math.abs(y - (125 - (x - 105) * 0.18)) < 1.5) ||
        (x > 155 && x <= 170 && Math.abs(y - (116 + (x - 155) * 0.93)) < 1.5);
      const color = panorama
        ? panoramaColor(x, y)
        : line ? [251, 191, 36] : border ? [110, 139, 150] : inside ? [62, 83, 102] : [31, 51, 66];
      const alpha = sample === "glare" ? Math.max(0, 1 - Math.hypot(x - 143, y - 118) / 49) : 0;
      const offset = y * (width * 3 + 1) + 1 + x * 3;
      for (let channel = 0; channel < 3; channel++) {
        rows[offset + channel] = Math.round(color[channel] * (1 - alpha) + 255 * alpha);
      }
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const bytes = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return "data:image/png;base64," + bytes.toString("base64");
}

// 独立场景包含地面标线、完整车辆轮廓及障碍物。
function panoramaColor(x: number, y: number): number[] {
  if (Math.hypot(x - 178, y - 166) < 15 || Math.hypot(x - 289, y - 166) < 15) return [31, 41, 52];
  if (x >= 153 && x <= 313 && y >= 132 && y < 164) return [65, 101, 133];
  if (x >= 187 && x <= 274 && y >= 109 && y < 132) return [93, 126, 151];
  if (x >= 331 && x <= 356 && y >= 83 && y < 174) return [143, 114, 80];
  if (y >= 200 && y <= 204 && x % 80 < 48) return [238, 206, 136];
  return y >= 174 ? [97, 103, 108] : [180, 191, 200];
}

const samples = new Map<string, string>();

export function syntheticVisionPhoto(sample: unknown): string | undefined {
  if (sample !== "clear" && sample !== "glare" && sample !== "panorama") return;
  const image = samples.get(sample) ?? samplePng(sample);
  samples.set(sample, image);
  return image;
}
