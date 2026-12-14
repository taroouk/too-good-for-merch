"use client";

// Fix List 8.1: a large artwork file arrives slowly, and a browser paints a half-downloaded picture top-down -- which looks
// like a squashed strip (or a blank card). Keep it hidden, with a loading mark behind, until the whole file is there.
import { useState, type ImgHTMLAttributes } from "react";

export default function LoadedImg({ src, style, className, alt, onLoad, onError, ...rest }: ImgHTMLAttributes<HTMLImageElement>) {
  const [settledSrc, setSettledSrc] = useState<unknown>(null);
  const settled = settledSrc === src;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...rest}
      // An image that finished before React attached the handlers never fires onLoad.
      ref={(node) => {
        if (node?.complete && node.naturalWidth > 0 && !settled) setSettledSrc(src);
      }}
      src={src}
      alt={alt ?? ""}
      className={[className, settled ? "" : "studio-img-loading"].filter(Boolean).join(" ")}
      style={style}
      onLoad={(event) => {
        setSettledSrc(src);
        onLoad?.(event);
      }}
      onError={(event) => {
        setSettledSrc(src);
        onError?.(event);
      }}
    />
  );
}
