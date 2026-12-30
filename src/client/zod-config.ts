import { z } from 'zod';

// Disable Zod v4's runtime `new Function('')` eval probe so strict CSPs (`script-src 'self'`)
// never emit `securitypolicyviolation` (`script-src:eval`) reports during module init.
z.config({ jitless: true });
