import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChromeRemoteDesktopLink } from "./dashboard";

describe("Chrome Remote Desktop dashboard action", () => {
  it("is an independent safe external link with monitor and external-link icons", () => {
    const html = renderToStaticMarkup(<ChromeRemoteDesktopLink />);

    expect(html).toContain('href="https://remotedesktop.google.com/access"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Open Chrome Remote Desktop");
    expect(html.match(/<svg/g)).toHaveLength(2);
    expect(html).not.toContain("disabled");
  });
});
