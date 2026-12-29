# Shared libraries

Code shared between the userscripts in this repo. Userscripts can't import each other, but the `@require` header loads a plain JavaScript file before the script runs.

| Library | Description | Required grants |
| --- | --- | --- |
| [autoCloser.js](autoCloser.js) | Countdown popup that closes the tab, used by the [auto-closers](../userscripts/autoclosers). | `GM_getValue`, `GM_setValue`, `window.close` |

## Using a library

Add a `@require` line, plus every grant the library needs. A library can't declare its own grants.

```js
// @require      https://raw.githubusercontent.com/ad08fee3/userscripts/lib-v1/lib/autoCloser.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        window.close
```

Then call it from the script:

```js
AutoCloser.start({ storageKey: 'my_script_countdown_sec' });
```

## How versions work

The `lib-v1` in that URL is a git tag, which is a permanent name for one commit. The URL means "the copy of `lib/autoCloser.js` from the commit named `lib-v1`", so later changes on `main` don't affect it.

We use tags instead of pointing at `main` because script managers cache required files, and might not notice when the contents change. A new tag makes a new URL, which has to be downloaded. It also means a library change can't break a script until that script opts in.

One tag covers the whole `lib/` folder. The numbers go up by one each time: `lib-v1`, `lib-v2`, and so on.

## Releasing a change

For example, to go from `lib-v1` to `lib-v2`:

1. Edit the library.
2. In each script that should get the change, update the `@require` URL to `lib-v2` and bump `@version`. Other scripts can stay on `lib-v1`.
3. Commit everything together.
4. Tag that commit, then push the branch and the tag:

   ```bash
   git tag lib-v2
   git push origin main lib-v2
   ```

A plain `git push` does not push tags. If the tag is missing on GitHub, the `@require` URL returns a 404 and the scripts can't load the library.

Never move or reuse a tag that has been pushed, because anyone who already downloaded that URL may keep the old code. If a release has a bug, fix it in the next version.

Run `git tag --list "lib-v*"` to see the existing versions.
