/**
 * Stands in for the `server-only` marker package under the test runner.
 *
 * The real module throws on load unless React resolves it through the
 * `react-server` condition, which is precisely what makes it a useful guard in
 * the source and an obstacle here. Swapping it for nothing lets the server
 * modules be exercised directly without relaxing the guard that keeps them out
 * of a browser bundle.
 */
export {};
