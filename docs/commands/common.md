# Common / Shell Commands

## File System

```sh
pwd
```
Print the current working directory.

```sh
find <path> -name "<pattern>"
```
Find files matching a name pattern under a given path.

```sh
find . -path './.git' -prune -o \( -name package.json -o -name pyproject.toml -o -name Makefile -o -name justfile -o -name requirements.txt \) -print
```
Find common build and test manifest files while skipping the Git metadata directory.

```sh
ls <path>
```
List files and directories at the given path.

```sh
mkdir -p <path>
```
Create a directory and any missing parent directories.

```sh
command -v <command>
```
Print the path to an installed command if it is available.

```sh
if [ -f package.json ]; then npm run -s lint; else echo 'No repository-level package.json; no lint/build/test scripts found.'; fi
```
Run lint if a root `package.json` exists; otherwise print that no repository-level scripts were found.

## Network

```sh
curl -Ifs <url> >/dev/null
```
Send a silent HEAD request and fail fast if the URL is unreachable.

```sh
curl -fsSL <url>
```
Fetch a URL body silently, while still failing on HTTP errors.

## `git status --short`

Shows a compact summary of the working tree state.

## `git status --short --untracked-files=all`

Shows a compact summary of the working tree, including every untracked file path.

## `cd /workspace && git --no-pager status --short && ls`

Checks concise git status in the repo root and then lists top-level files/directories.

## JavaScript / Node.js

```sh
npm init -y --silent
```
Initialize a default npm package manifest with minimal output.

```sh
npm test --silent
```
Run a package's test script with minimal output.

```sh
npm install --silent <package> [<package>...]
```
Install one or more npm packages with minimal console output.

```sh
node - <<'NODE'
// JavaScript
NODE
```
Run an inline Node.js script from standard input.

## Shell Utilities

```sh
mktemp -d
```
Create a unique temporary directory.

```sh
sed -n '<start>,<end>p' <file>
```
Print only a selected line range from a file.
