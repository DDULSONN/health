// The mobile menu stays closed; do not initialize a live account in the fixture.
export default function dynamic() {
  return function FixtureUserMenu() { return null; };
}
