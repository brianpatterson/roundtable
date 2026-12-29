import type { FileSkill, FileSubskill } from './types.js';

/** Its subskills in display order, by the name the Exercises below use for them. */
const subskills = {
  threats: { id: '5ac47bbf-444e-4b53-8678-c059b8645879', name: 'Threat modeling' },
  xss: { id: '698e0fe7-c2f7-4f62-ab99-637f7170db88', name: 'Cross-site scripting' },
  authentication: {
    id: 'd942ccbc-5e1e-45e9-879b-9238524dca0e',
    name: 'Authentication and sessions',
  },
  accessControl: { id: '5a91d35b-33a5-4585-a19e-af2dbd27730b', name: 'Access control' },
  injection: { id: 'e19506b4-94aa-4480-abc1-ec82a144b61f', name: 'Injection and untrusted input' },
  crossOrigin: { id: '6c12845f-3532-4f8f-b77e-694049d722a2', name: 'Cross-origin requests' },
  browserDefenses: { id: '6906c4d8-bd48-4229-b6b0-8d3ba500bf69', name: 'Browser defenses' },
  secrets: { id: 'e9dd1f04-92aa-4b8d-819b-59fc0b11fc37', name: 'Passwords, keys and secrets' },
  supplyChain: {
    id: '1095c3f8-6938-4c17-b9d7-1431cf4605b6',
    name: 'Dependencies and supply chain',
  },
} as const satisfies Record<string, FileSubskill>;

export const SECURITY: FileSkill = {
  id: 'd501138a-e50d-4fa4-84bb-044c376c13c2',
  name: 'Security',
  interviewTypes: [],
  subskills: Object.values(subskills),
  // From easiest to hardest: the app keeps this order.
  exercises: [
    {
      id: '0a255bb6-e608-4ed2-bfbd-68b2608e6e62',
      title: 'Explain each risk in the OWASP Top 10 with an example',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/owasp-top-10-overview.md',
      subskillIds: [subskills.threats.id],
    },
    {
      id: 'a1ceed1f-76f9-4cc9-aa2f-90cdf01dd7b9',
      title: 'Tell stored, reflected and DOM XSS apart, with an example of each',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/xss-stored-reflected-dom.md',
      subskillIds: [subskills.xss.id],
    },
    {
      id: 'a64064ad-35a1-4117-b20e-403eba041b16',
      title: 'Store passwords so that a leaked database gives none away',
      link: 'https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html',
      subskillIds: [subskills.secrets.id, subskills.authentication.id],
    },
    {
      id: '6704aa69-e091-4468-9214-df9f73be3534',
      title: 'Fix a search endpoint that is open to SQL injection',
      link: 'https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html',
      subskillIds: [subskills.injection.id],
    },
    {
      id: '306e4182-6176-4498-bba8-ba4cdde972ad',
      title: 'Render a comment that contains HTML without allowing XSS',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/xss-defenses-escaping-sanitization.md',
      subskillIds: [subskills.xss.id, subskills.injection.id],
    },
    {
      id: 'bc6c1582-a013-4a77-ae19-826824c0bea6',
      title: 'Explain what CORS protects and what it doesn’t',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/cors-security-view.md',
      subskillIds: [subskills.crossOrigin.id],
    },
    {
      id: 'a0f709a2-4a0e-4778-a792-a1d4e651dff7',
      title: 'Protect a money transfer form from CSRF',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/csrf.md',
      subskillIds: [subskills.crossOrigin.id, subskills.authentication.id],
    },
    {
      id: 'e038d8f5-869b-4678-b318-b9b069f634b3',
      title: 'Stop another site from framing yours',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/clickjacking-frame-protection.md',
      subskillIds: [subskills.crossOrigin.id, subskills.browserDefenses.id],
    },
    {
      id: '33541268-f6c6-4985-9b15-0b2bdebb19f4',
      title: 'Choose the security headers for a new site',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/security-headers-hsts-x-frame-options.md',
      subskillIds: [subskills.browserDefenses.id],
    },
    {
      id: '9030136b-ef5e-4217-8998-bfef1adfe0f8',
      title: 'Load a third-party script you don’t fully trust',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/subresource-integrity-sri.md',
      subskillIds: [subskills.supplyChain.id, subskills.browserDefenses.id],
    },
    {
      id: '7de394af-036a-4bab-8ab0-5c09792acf54',
      title: 'Choose between a session cookie and a JWT for a web app',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/jwt-usage-pitfalls.md',
      subskillIds: [subskills.authentication.id],
    },
    {
      id: '93eee625-7661-4cbb-bd21-c7a9a8b288d3',
      title: 'Fix an endpoint that shows one user another user’s invoice',
      link: 'https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html',
      subskillIds: [subskills.accessControl.id],
    },
    {
      id: 'd4d451d7-7e4e-4c5b-9b01-4f839c2040ae',
      title: 'Design roles and permissions for an app many companies share',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/authorization-rbac-abac.md',
      subskillIds: [subskills.accessControl.id, subskills.threats.id],
    },
    {
      id: '2b912657-fb6e-4a2e-80f7-cddccb133141',
      title: 'Walk through “Sign in with…” using OAuth, OIDC and PKCE',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/oauth-2-0-oidc.md',
      subskillIds: [subskills.authentication.id],
    },
    {
      id: '3e09dd6b-20e9-48e4-a465-58414dead55e',
      title: 'Accept file uploads from strangers',
      link: 'https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html',
      subskillIds: [subskills.injection.id, subskills.threats.id],
    },
    {
      id: '09a4c91d-1a4b-4deb-a62f-71ff377fcd6e',
      title: 'Respond to an API key committed to a public repository',
      link: 'https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html',
      subskillIds: [subskills.secrets.id],
    },
    {
      id: '3d53a03c-4618-440e-a0eb-8a7e9053dca3',
      title: 'Respond to a compromised npm package in your build',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/dependency-supply-chain-security.md',
      subskillIds: [subskills.supplyChain.id],
    },
    {
      id: '92bce33f-7db8-49b3-9c86-7bc2216ae07e',
      title: 'Write a Content Security Policy for an app with inline scripts',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/10-security/topics/content-security-policy-csp.md',
      subskillIds: [subskills.browserDefenses.id, subskills.xss.id],
    },
    {
      id: '4195faef-ceee-4ff0-865f-cd853b82352a',
      title: 'Fetch a URL that a user gives your server, without SSRF',
      link: 'https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html',
      subskillIds: [subskills.injection.id, subskills.threats.id],
    },
    {
      id: 'ca1e66ed-d97f-4a9f-8e03-7ba2f140a711',
      title: 'Threat model a password reset flow',
      link: 'https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html',
      subskillIds: [subskills.threats.id, subskills.authentication.id],
    },
  ],
  credits: [
    {
      name: 'Frontend interview questions by sumitsingh4411 and contributors',
      url: 'https://github.com/sumitsingh4411/frontend-interview-questions',
      license: 'MIT',
      licenseUrl:
        'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/LICENSE',
      changes:
        'We link to 13 of its security topics. The titles, the grouping and the other Exercises are ours.',
    },
  ],
};
