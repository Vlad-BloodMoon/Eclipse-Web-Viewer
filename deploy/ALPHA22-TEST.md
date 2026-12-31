# Alpha 22 — BloodMoon candidate
Alpha 21 is the last confirmed installed version (castle visible; warm cache reported instant). Alpha 22 combines the navigation and environment/LOD/texture fixes. It does not claim complete parity, real avatars or full physics validation.
- Back/front/first/free camera modes, turning vs deliberate Shift-left/right sidestep; vertical look, focus sun/moon.
- Authentic shared environment by default, OpenSim built-in default cycle retrieved from authorized ViewerAsset capability, fixed local time choices; custom moon scale and texture/brightness, procedural stars. No change to grid environment. If the default cannot be obtained, presets are unavailable.
- Anchor-based geometry allocation, LOD hysteresis, texture demand restricted to real mesh faces, no-op quality upgrades eliminated. Real loading speeds and remaining mesh distortions not measured.
- See NAVIGATION-ALPHA22.md and ENVIRONMENT-ALPHA22.md in the repository.
Install only after successful CI: verify SHA256SUMS + COMMIT.txt, unpack the candidate archive to a fresh directory, sudo bash deploy/update-bloodmoon-pilot.sh. Script backs up existing pilot and rolls back on failed checks, leaves other grid services untouched.
One meaningful acceptance: connect Welcome, compare castle from different angles; move forward and turn, switch rear/front/first-person, look at moon under shared environment, switch local midday then back to shared. Observe first load (only once, no need to repeat cache tests already done); report only major failures. Existing placeholders are not final avatars.
