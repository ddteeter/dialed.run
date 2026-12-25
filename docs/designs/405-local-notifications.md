# Design: 405 the notification after a run, and where a tap leads

> Lane 33b, wave 33. #1957 (PLAT-03a), on design 404. Spec:
> `docs/ios/workplan/03-platform.md`, "Notifications" and PLAT-03a. Words:
> `docs/design-deltas/round-72.md`, items 9 and 10f. No push.

## Problem

Design 404 finds a finished run. This shows "What did you wear?", asks for
permission to, and takes a tap to that run.

## Approach

- `LocalNotification` (`DialedDomain`): the words, and an id that is the
  workout's, so posting twice replaces.
- `DeepLinkRoute` (`DialedDomain`): reads a notification's payload. Bell
  kinds, kits and profiles are cases to add. `LogStep` picks attach-kit or
  verdict once the run's kit is known.
- `HealthSetupStep` (`DialedDomain`): Health's page, then notifications'.
- `NotificationScheduler`, `NotificationAccess`, `RouteInbox`
  (`DialedPlatform`). The inbox holds a tap until a screen takes it, which is
  what makes a cold start work.
- `SystemNotifications` (`DialedAdapters`): the centre and its delegate.

## Where this departs from the plan

- **One category, not none.** iOS takes the words for hidden previews, "Run
  ready to log", from a category. It has no buttons.
- **No app delegate.** The centre's delegate must be set before launch
  finishes, and `CompositionRoot` is made before that.
- **No badge permission.** Nothing here sets one. Push asks for it (S-14).

## Contract touches

Schema, bindings, routes, web, entitlements, `Info.plist`: **none**.
`project.yml` (the owner's), needed to wire this into the app and not in this
change: `- package: DialedPlatform` under the `Dialed` target's dependencies.

## Test plan

`swift test`: the words, the payload's round trip and refusals, the order of
the two questions, the inbox. The journey through foreground, background and
cold start needs the screens a tap leads to, so it goes to the Health screens'
issue. The device checklist has notifications off, and previews hidden.

## Open questions

- In iOS's Settings, the app's page links to the app's own switches. The
  friends build has no such screen; until it does, that link can only open You.
