import { Body } from "@react-email/body";
import { Button } from "@react-email/button";
import { Container } from "@react-email/container";
import { Head } from "@react-email/head";
import { Hr } from "@react-email/hr";
import { Html } from "@react-email/html";
import { Link } from "@react-email/link";
import { Preview } from "@react-email/preview";
import { Text } from "@react-email/text";
import type { CSSProperties, JSX } from "react";

import type { EmailContent, EmailLinkList } from "./content";
import { EMAIL_PALETTE } from "./palette";

/**
 * The one email layout (round 26: "THE EMAILS · PLAIN, ONE BUTTON"): the
 * bracket wordmark, the body, one pink button, a quiet foot, and a footer
 * that always links the privacy policy (decision D-52).
 *
 * React Email's components, because an email client is not a browser:
 * they emit the table layout and Outlook's button padding hacks that a
 * plain `<a>` loses. Every style is inline for the same reason — most
 * clients strip `<style>`, and none reads a CSS custom property, which is
 * why the colours are `EMAIL_PALETTE`'s literals.
 *
 * The type is the brand's families with the web-safe fallbacks a client
 * without them will use; no size here is a new step, each is the nearest
 * of `tokens.css`'s (body 16, small 14, micro 12).
 */

function sans() {
  return "Archivo, Helvetica, Arial, sans-serif";
}
function mono() {
  return "'IBM Plex Mono', Menlo, Consolas, monospace";
}

function bodyStyle(): CSSProperties {
  return {
    backgroundColor: EMAIL_PALETTE.ground,
    color: EMAIL_PALETTE.ink,
    fontFamily: sans(),
    margin: 0,
    padding: "24px 0",
  };
}

function cardStyle(): CSSProperties {
  return {
    backgroundColor: EMAIL_PALETTE.panel,
    maxWidth: "480px",
    padding: "24px",
  };
}

function wordmarkStyle(): CSSProperties {
  return {
    fontFamily: mono(),
    fontSize: "14px",
    margin: "0 0 24px",
  };
}

function bracketStyle(): CSSProperties {
  return { color: EMAIL_PALETTE.action };
}
function runStyle(): CSSProperties {
  return { color: EMAIL_PALETTE.muted };
}

function textStyle(): CSSProperties {
  return {
    fontSize: "16px",
    lineHeight: "24px",
    margin: "0 0 24px",
  };
}

/**
 * Pink is action (CLAUDE.md §Forms), and text on it is always ink
 * (T1's `--action` row).
 */
function buttonStyle(): CSSProperties {
  return {
    backgroundColor: EMAIL_PALETTE.action,
    borderRadius: "999px",
    color: EMAIL_PALETTE.ink,
    fontSize: "16px",
    fontWeight: 600,
    padding: "12px 24px",
  };
}

function footStyle(): CSSProperties {
  return {
    color: EMAIL_PALETTE.quiet,
    fontSize: "14px",
    lineHeight: "20px",
    margin: "24px 0 0",
  };
}

/**
 * A link list's heading: the body's size, set in its weight, after the
 * foot's quiet line.
 */
function listHeadingStyle(): CSSProperties {
  return {
    fontSize: "16px",
    fontWeight: 600,
    lineHeight: "24px",
    margin: "24px 0 8px",
  };
}

/**
A link in a list, underlined in the body's ink.
*/
function listLinkStyle(): CSSProperties {
  return {
    color: EMAIL_PALETTE.ink,
    textDecoration: "underline",
  };
}

function ruleStyle(): CSSProperties {
  return {
    borderColor: EMAIL_PALETTE.hairline,
    margin: "24px 0",
  };
}

function footerStyle(): CSSProperties {
  return {
    color: EMAIL_PALETTE.muted,
    fontSize: "12px",
    lineHeight: "18px",
    margin: 0,
  };
}

/**
 * Legal and settings links are underlined inline, like the privacy page's
 * (round 26 #14: "legal cross-references have to be findable").
 */
function footerLinkStyle(): CSSProperties {
  return {
    color: EMAIL_PALETTE.quiet,
    textDecoration: "underline",
  };
}

/**
 * A list of links under its heading, one to a line, and the line after
 * them: the reset email's tokens that still work.
 */
function LinkList({ list }: Readonly<{ list: EmailLinkList }>): JSX.Element {
  return (
    <>
      <Text style={listHeadingStyle()}>{list.heading}</Text>
      <Text style={textStyle()}>{list.lead}</Text>
      <Text style={textStyle()}>
        {list.links.map((link, index) => (
          <span key={link.href}>
            {index === 0 ? undefined : <br />}
            <Link href={link.href} style={listLinkStyle()}>
              {link.label}
            </Link>
          </span>
        ))}
      </Text>
      <Text style={textStyle()}>{list.after}</Text>
    </>
  );
}

export function EmailLayout({
  content,
}: Readonly<{ content: EmailContent }>): JSX.Element {
  return (
    <Html lang="en">
      <Head />
      <Preview>{content.body}</Preview>
      <Body style={bodyStyle()}>
        <Container style={cardStyle()}>
          <Text style={wordmarkStyle()}>
            <span style={bracketStyle()}>[</span> dialed
            <span style={runStyle()}>.run</span>{" "}
            <span style={bracketStyle()}>]</span>
          </Text>
          <Text style={textStyle()}>{content.body}</Text>
          {content.lines === undefined ? undefined : (
            <Text style={textStyle()}>
              {content.lines.map((line, index) => (
                <span key={line}>
                  {index === 0 ? undefined : <br />}
                  {line}
                </span>
              ))}
            </Text>
          )}
          {content.button === undefined ? undefined : (
            <Button href={content.button.href} style={buttonStyle()}>
              {content.button.label}
            </Button>
          )}
          <Text style={footStyle()}>{content.foot}</Text>
          {content.list === undefined ? undefined : (
            <LinkList list={content.list} />
          )}
          <Hr style={ruleStyle()} />
          {content.reason === undefined ? undefined : (
            <Text style={footerStyle()}>{content.reason}</Text>
          )}
          <Text style={footerStyle()}>
            dialed.run
            {content.footer.map((link) => (
              <span key={link.label}>
                {" · "}
                <Link href={link.href} style={footerLinkStyle()}>
                  {link.label}
                </Link>
              </span>
            ))}
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
