## [0.9.0](https://github.com/Phala-Network/phala-cloud/compare/js-v0.9.0-beta.1...js-v0.9.0) (2026-12-30)

### docs

- explain API keys that require approval ([945c89a](https://github.com/Phala-Network/phala-cloud/commit/945c89ad46a423546f7227667307c30a34602abb))

### feat

- fail with a clear error for API keys that require approval ([482e62d](https://github.com/Phala-Network/phala-cloud/commit/482e62d5b0de23487f65f66d18c1674737a8b1de))
- **js:** read versioned billing balances and allow missing auth credits ([8ad11a2](https://github.com/Phala-Network/phala-cloud/commit/8ad11a214ff9b4647f87f2634993064ea75b7825))
- **js:** select the balance snapshot and support the identity preview ([bc4114f](https://github.com/Phala-Network/phala-cloud/commit/bc4114fcef9639929caeb5e40b706efbd77e42f5))

### fix

- **js:** allow balance version overrides and preserve new fields ([49f3325](https://github.com/Phala-Network/phala-cloud/commit/49f3325d2bad57bcc2ab6aec53c21975527f1cc6))

### refactor

- **js:** validate balance timestamps with the ISO schema ([f90ccc6](https://github.com/Phala-Network/phala-cloud/commit/f90ccc611ca0698247872b44c2773d94be67f3a4))
## [0.9.0-beta.1](https://github.com/Phala-Network/phala-cloud/compare/js-v0.8.0...js-v0.9.0-beta.1) (2026-12-22)

### feat

- **cli:** make GPU rental fallback opt-in ([94b755d](https://github.com/Phala-Network/phala-cloud/commit/94b755d256c44c2832ceb3915f3a469eb769d1ac))
- **domains:** upgrade dstack-ingress to 2.9 and add acme_profile support ([67493fc](https://github.com/Phala-Network/phala-cloud/commit/67493fcddd7cdc3551088a0daa39c6ee813c4ed1))
- issue CVM SSH certificates in JavaScript, Python and Go ([c4442e0](https://github.com/Phala-Network/phala-cloud/commit/c4442e0217cc8c8f0152798bd29b659830b13440))
- **sdk:** expose KMS policy separately from Cloud identity ([93a7686](https://github.com/Phala-Network/phala-cloud/commit/93a7686b544619b2b76387d85abd959038796149))
- **sdk:** parse dns_setup_step and dns_checked_at on domains ([436e9d4](https://github.com/Phala-Network/phala-cloud/commit/436e9d42de287c8c27ddf31a4167871a838ec16a))
- **sdk:** support GPU rental launch and payment stages ([de1b06f](https://github.com/Phala-Network/phala-cloud/commit/de1b06f595eeca0b806d7853774cc1d6ce6d4e19))

### fix

- restore SDK and CLI dependency checks ([e4aaeba](https://github.com/Phala-Network/phala-cloud/commit/e4aaeba7e58c8a6d904710f191a7863e299ab816))
- **sdk:** contain GPU stage credentials across hooks and retries ([ad1ebc4](https://github.com/Phala-Network/phala-cloud/commit/ad1ebc4c1a34c3a03c901c7530f5c772a60efa12))
- **sdk:** keep guest GPU polling separate from workspace requests ([2bc79c0](https://github.com/Phala-Network/phala-cloud/commit/2bc79c0df7367b4b3474291d1e261f59c825c1dd))
- **sdk:** preserve GPU stage request hooks and sanitize errors ([e84108d](https://github.com/Phala-Network/phala-cloud/commit/e84108dc0dfb6b5192d9dc91e9b03599634d091f))
- **sdk:** protect GPU rental stage credentials and complete the API ([d701594](https://github.com/Phala-Network/phala-cloud/commit/d701594d212212a6b0ccdbc1b76609bebbfb0d9d))
- **sdk:** reject unknown GPU rental options ([2284eb9](https://github.com/Phala-Network/phala-cloud/commit/2284eb97b6409485b5b6b0c0a0822a44bb46dfaf))
## [0.8.0](https://github.com/Phala-Network/phala-cloud/compare/js-v0.7.0...js-v0.8.0) (2026-12-09)

### ⚠ BREAKING CHANGE

- **js:** align launch token actions with the keep-every-token model

### docs

- **js:** note the launch token action changes ([bd2fa03](https://github.com/Phala-Network/phala-cloud/commit/bd2fa032a58d18f8d147e5c1bd24eee8a96d9954))

### feat

- **js:** add staged launch token rotation actions ([d34d155](https://github.com/Phala-Network/phala-cloud/commit/d34d1552c616287d30a5f12a9fd453e336751be9))
- **js:** align launch token actions with the keep-every-token model ([36c95d7](https://github.com/Phala-Network/phala-cloud/commit/36c95d76a62fd0d686fd17e81658f8bb244904a2))
## [0.7.0](https://github.com/Phala-Network/phala-cloud/compare/js-v0.7.0-beta.1...js-v0.7.0) (2026-12-07)

## [0.7.0-beta.1](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.8...js-v0.7.0-beta.1) (2026-12-04)

### feat

- **js:** accept expected_compose_hash and read port policy warnings on CVM patch ([4bb1deb](https://github.com/Phala-Network/phala-cloud/commit/4bb1debd6ddd4338ee13da9f10fafb5a289d50c0))
- **js:** accept KMS contract slug in provisionCvm and type finality fields ([0545590](https://github.com/Phala-Network/phala-cloud/commit/05455904cf7a52ea9fe55d5cf6c4ffb6344002ca))
- **js:** let patchCvm set and reset requirements.gpu_policy ([9f58a7b](https://github.com/Phala-Network/phala-cloud/commit/9f58a7bf0a62c591ba85484542e579b7dfd27c8c))

### fix

- **js:** expose the prepared compose hash on patchCvm ([64cefca](https://github.com/Phala-Network/phala-cloud/commit/64cefca1e588e3b7c363486f6fe0ffbd98e8aaa8))
- **js:** preserve kms_info.slug on v20260121 CVM schemas ([abbd424](https://github.com/Phala-Network/phala-cloud/commit/abbd424f1a58faa50d95d60c1da9146a02bdc245))
- **js:** preserve string manifest_version in remaining response schemas ([35efc25](https://github.com/Phala-Network/phala-cloud/commit/35efc250dc7894e4387d7b87442e9cdec4701b09))
- **js:** preserve string manifest_version in VM info schema ([73b2ae0](https://github.com/Phala-Network/phala-cloud/commit/73b2ae0191393b7efe85064ea26432d6d3f5bb9a))
- **sdk,cli:** align KmsContract and OnChainKmsContract fields across SDKs ([28b1d00](https://github.com/Phala-Network/phala-cloud/commit/28b1d00f8ecb23c9874aa80d2f0ea5cc9a1503b2))
## [0.6.8](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.7...js-v0.6.8) (2026-11-26)

### fix

- **js:** make confirmFinalityReplacement optional on the compose commit request ([3a1655c](https://github.com/Phala-Network/phala-cloud/commit/3a1655cad5085495cedd5e4f499c73224ece17a1))
## [0.6.7](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.7-beta.4...js-v0.6.7) (2026-11-26)

### fix

- **js:** accept a null swap_size in app compose ([6ffa673](https://github.com/Phala-Network/phala-cloud/commit/6ffa6734733a0c9fcbd448243676d20915b5618c))
## [0.6.7-beta.4](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.7-beta.3...js-v0.6.7-beta.4) (2026-11-26)

### fix

- **js:** return the accepted update from updateOsImage ([f7adc7a](https://github.com/Phala-Network/phala-cloud/commit/f7adc7ae126e167c8fe07ad34fe0ea91d7082154))
## [0.6.7-beta.3](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.7-beta.2...js-v0.6.7-beta.3) (2026-11-26)

### feat

- **js:** accept confirmFinalityReplacement in confirmCvmPatch ([5d48b95](https://github.com/Phala-Network/phala-cloud/commit/5d48b95697da310a12b467d05aa868483efdce31))
- **js:** align CVM and app request fields with the API ([a204508](https://github.com/Phala-Network/phala-cloud/commit/a20450844c761284c8b0f636d43a63cb886a63c3))
- **js:** confirm before replacing a pending on-chain update ([160ea24](https://github.com/Phala-Network/phala-cloud/commit/160ea245f4c6380c343812386ba0c8c086d8e9a8))
## [0.6.7-beta.2](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.7-beta.1...js-v0.6.7-beta.2) (2026-11-25)

### docs

- **js:** explain choosing init scripts and checking their bytes ([0c6716a](https://github.com/Phala-Network/phala-cloud/commit/0c6716a42a701134c8f0124ffcbf8401212956ed))

### feat

- **js:** fill init-script catalog and compose wipe confirm ([9b0744a](https://github.com/Phala-Network/phala-cloud/commit/9b0744a6ea83f058fea65bfd59d704109fc4a2c2))

### fix

- **js:** default has_custom_scripts to false like the Python and Go SDKs ([8399ed4](https://github.com/Phala-Network/phala-cloud/commit/8399ed46b90ab14d3ca0e7bfcda5b7c52cf4dd03))
## [0.6.7-beta.1](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.6...js-v0.6.7-beta.1) (2026-11-25)

### feat

- **js:** add CVM drafts and finality tracking ([d788ed9](https://github.com/Phala-Network/phala-cloud/commit/d788ed943574584ba1cd644c8cb1712c8b756138))
- **js:** add runtime_tmpfs init script slug ([3c68dfa](https://github.com/Phala-Network/phala-cloud/commit/3c68dfacd497513265715f24c057486c33981c05))
- **js:** let the server own init script names ([35e572c](https://github.com/Phala-Network/phala-cloud/commit/35e572cbf30f6bcf5d1d99274bf1e57b35a3de2b))
- **sdk:** guard draft mutations with reviewed entry IDs ([442524c](https://github.com/Phala-Network/phala-cloud/commit/442524c54d2b4b5785182e20b0ed5afc939c492f))
- **sdk:** wait for KMS encryption key finality ([19424b1](https://github.com/Phala-Network/phala-cloud/commit/19424b1c7a7cf99c37e23fd97aa91e7b4e1b0583))

### fix

- **js:** expose the KMS public key wait on the client ([fbd475c](https://github.com/Phala-Network/phala-cloud/commit/fbd475cf8322fdee70507dd8d20c41bc4b742a2a))
- **sdk:** keep compose registration receipts off stdout ([5bd7c09](https://github.com/Phala-Network/phala-cloud/commit/5bd7c09210d19e119fbe08bc7c61229c5eb8596a))
- **sdk:** keep environment approval responses distinguishable ([e9fd45f](https://github.com/Phala-Network/phala-cloud/commit/e9fd45f2b23f0789e84cdd383fbb760a87d5fbde))
- **sdk:** preserve finality polling through transient responses ([5925edb](https://github.com/Phala-Network/phala-cloud/commit/5925edb1ab010556a67e8614af0e1421e12447b5))
- **sdk:** preserve legacy finality submission responses ([df8567e](https://github.com/Phala-Network/phala-cloud/commit/df8567ee8403023a047f0553961319d75ef836d8))
- **sdk:** tolerate finality response and polling changes ([3c50201](https://github.com/Phala-Network/phala-cloud/commit/3c50201153087a0c58e646032dde9dfd58cd0697))
## Unreleased

### ⚠ BREAKING CHANGE

- **js:** `commitCvmComposeFileUpdate` and its safe variant can now return an acceptance object when an update is waiting for on-chain finality. The default return type is `CvmFinalityWaitAccepted | undefined`. Widen explicit `undefined` return annotations and check for a result before reading its fields.

## [0.6.6](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.6-beta.1...js-v0.6.6) (2026-11-24)

## [0.6.6-beta.1](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.5...js-v0.6.6-beta.1) (2026-11-24)

### feat

- **cli:** pace API request starts ([9826244](https://github.com/Phala-Network/phala-cloud/commit/98262448b0dc848fb3a271f31749b490df1263b2))
- **js:** add custom domain actions ([f770916](https://github.com/Phala-Network/phala-cloud/commit/f770916e469a14280f41a72f1a951c1285a054fd))
- **js:** dual-generation DstackApp contract support with app epochs ([e897a61](https://github.com/Phala-Network/phala-cloud/commit/e897a6161058b22d9896adf34dc58e289306a330))
- **js:** expose ssh_key_ids on provision and enabled_ssh_access on CVM info ([2bbdfda](https://github.com/Phala-Network/phala-cloud/commit/2bbdfdab503a58d3595cab45eee9debe40817fa0))

### fix

- **cli:** retry rate-limited wait polls ([4c0de69](https://github.com/Phala-Network/phala-cloud/commit/4c0de69b8067bc548b16df95418b71789ac4291b))
- **deps:** adapt to execa 10, noble curves v2 and biome 2 markdown formatting ([c0e3f79](https://github.com/Phala-Network/phala-cloud/commit/c0e3f79e9f4b6e15d913d85d3d84ffa1eab02a52))
- **js:** epoch review follow-ups — removal range, cache scope, epoch reads ([2bb44e7](https://github.com/Phala-Network/phala-cloud/commit/2bb44e72907a9d5d870963d31b1e129067f5b56f))
- **js:** no shared cache bucket for chain-less clients ([e88c7e1](https://github.com/Phala-Network/phala-cloud/commit/e88c7e1d41f4f8b7c7c9e7e1d30dcd05c654036f))
- **sdk:** recover log followers after idle transport disconnects ([7a098db](https://github.com/Phala-Network/phala-cloud/commit/7a098dba75c7e18cd76ae9864b970a2afe7ee198))

### refactor

- Revert "chore(deps): hold back @types/node, typescript and @biomejs/biome major bumps" ([0a3c6b1](https://github.com/Phala-Network/phala-cloud/commit/0a3c6b1946732590900c41ff5c4f527c77c7c6f5))

## [0.6.5](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.4...js-v0.6.5) (2026-11-12)

### feat

- **js:** activate the 2026-11-11 API version ([dda4bcc](https://github.com/Phala-Network/phala-cloud/commit/dda4bcc14743d2cc931f3e2c00f9fc1eb4b8c5a8))
- **js:** add CVM GPU status actions ([8528bd0](https://github.com/Phala-Network/phala-cloud/commit/8528bd09301005a3bfbd5effed65215964eb0aae))
- **js:** default to the 2026-11-11 API version ([083be99](https://github.com/Phala-Network/phala-cloud/commit/083be9930d6761c03090c24544b3e7004c36d8a5))
- **js:** prepare GPU fields for versioned CVM detail ([4fb94b5](https://github.com/Phala-Network/phala-cloud/commit/4fb94b513fc07e521f01043dab371a4d9922a61f))
- **js:** prepare the versioned CVM detail schema ([fc4600d](https://github.com/Phala-Network/phala-cloud/commit/fc4600d7792627337bd92c351452bc5b16d1f42d))
- **js:** preserve exact CVM memory in MB ([3b14547](https://github.com/Phala-Network/phala-cloud/commit/3b14547a82b8ed88dd8b41e6f2e48ddd852a0075))
- **js:** support CVM compose opt-in ([5eb3617](https://github.com/Phala-Network/phala-cloud/commit/5eb3617dac08d78326c62a09127640a57f00f9ce))

### fix

- **cli:** adapt to the 2026-11-11 SDK default version type ([0297e5d](https://github.com/Phala-Network/phala-cloud/commit/0297e5d20c059905b7ff349846d7384c994fb6b0))
- **js:** expose k256_pubkey on versioned CVM KMS info ([8c55dfe](https://github.com/Phala-Network/phala-cloud/commit/8c55dfe676a5c2b412072a61896ff8d7bd914696))
- **js:** resolve SDK version for source consumers ([caee54d](https://github.com/Phala-Network/phala-cloud/commit/caee54d444018a59da8753caf5d5fd3d22eee0a5))
## [0.6.4](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.3...js-v0.6.4) (2026-11-11)

### fix

- **sdk:** align log error handling and container resolution across SDKs ([1d66cde](https://github.com/Phala-Network/phala-cloud/commit/1d66cde27ce0ad52d40a689c3b401873d80e5307))
- **sdk:** saturate JS backoff and clarify follow return types ([5731406](https://github.com/Phala-Network/phala-cloud/commit/57314061a5edd7ec3207bf08a30ebd8f83f1cb4e))
- **sdks:** close remaining log helper gaps from review ([c62ece4](https://github.com/Phala-Network/phala-cloud/commit/c62ece4ec338f73e9d44e08a6829bd589d001187))
- **sdks:** make log helpers behave the same in JS, Python, Go and the CLI ([873ff86](https://github.com/Phala-Network/phala-cloud/commit/873ff86de3f59b3af38a9014f4c93c22702c1aa6))
## [0.6.3](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.2...js-v0.6.3) (2026-11-10)

### fix

- **sdks:** align follow behavior verified against live log endpoints ([200cda6](https://github.com/Phala-Network/phala-cloud/commit/200cda6248e947e6bf125928feffdd391195fb80))
## [0.6.2](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.1...js-v0.6.2) (2026-11-10)

### feat

- **js:** include public_tcbinfo on 2025-10-28 CVM detail ([be57cdb](https://github.com/Phala-Network/phala-cloud/commit/be57cdb04ae023553b038d7d1f447728ebc6ca2b))

### fix

- **sdks:** handle guest errors in text streams and stop empty follow loops ([6e3cdeb](https://github.com/Phala-Network/phala-cloud/commit/6e3cdeb38c1fe01bd85727ba40e2be76711c7035))
- **sdks:** surface guest log errors instead of an NDJSON parse error ([28b49e4](https://github.com/Phala-Network/phala-cloud/commit/28b49e46184f9656f80beb3e9f764675aeb43e18))
## [0.6.1](https://github.com/Phala-Network/phala-cloud/compare/js-v0.6.0...js-v0.6.1) (2026-11-10)

### fix

- **sdks:** align log helper options and errors across SDKs ([a70487a](https://github.com/Phala-Network/phala-cloud/commit/a70487aae559bd5cb49b6906fb87f01936b8387c))
## [0.6.0](https://github.com/Phala-Network/phala-cloud/compare/js-v0.5.0...js-v0.6.0) (2026-11-10)

### docs

- **sdk:** describe presigned CVM log URL fields ([c37ccce](https://github.com/Phala-Network/phala-cloud/commit/c37ccce205a7f6c1839a8e67e18c35745b6884bc))

### feat

- **cli:** accept init-script files on create ([1153e1c](https://github.com/Phala-Network/phala-cloud/commit/1153e1c90771a98038e2af9fefb379309c7b181f))
- **cli:** add phala cvms init-scripts ([5103158](https://github.com/Phala-Network/phala-cloud/commit/51031582e96da1a680168c626541ed0bae4be146))
- **sdks:** add CVM log fetch and follow helpers ([1a1f8a9](https://github.com/Phala-Network/phala-cloud/commit/1a1f8a99b61cc5911deb9512e40d8225f43b5052))
- **sdks:** send a unified User-Agent from every SDK ([900700d](https://github.com/Phala-Network/phala-cloud/commit/900700da97788f474fbd2a6e820a8d6e29742aa4))
## [](https://github.com/Phala-Network/phala-cloud/compare/js-v0.4.0...js-v) (2026-11-07)

### ⚠ BREAKING CHANGE

- **js:** provisionCvm no longer accepts init_scripts as the object
  {env_merge: boolean}; send a slug list such as ["env_merge"].
- **js:** JavaScript: updateCvmVisibility returns { message, correlation_id, status } instead of the CVM record.
- **js:** JavaScript: patchCvm takes gpus as { gpus: [{ slot, product_id? }], attach_mode? } instead of { count, product_name }.
- **sdk:** Go: ProvisionComposeUpdateRequest.EncryptedEnv is removed. GetComposeHash normalizes by default, so callers comparing stored hashes get different values unless they pass false. NewClient returns an error for a negative WithMaxRetries, a base URL with userinfo, and missing credentials. WatchCVMState reconnects when the stream ends without a complete event, and the default MaxRetries of nil means unlimited, so pass a cancellable context or set MaxRetries. []string request fields use omitzero instead of omitempty, so a non-nil empty slice is sent as []. ConfirmCVMPatch sends X-Compose-Hash and X-Transaction-Hash headers with an empty JSON object body and returns correlation_id.
- **sdk:** JavaScript: watchCvmState with maxRetries N allows N+1 attempts, and MaxRetriesExceededError.attempts is N+1. The extend() factory receives Client<ApiVersion>, its result type omits withVersion and extend and re-types them, and extension methods on a withVersion clone return unknown.
- **js:** getComposeHash from @phala/cloud now always normalizes like the Phala Cloud backend and takes a single argument.
- **js:** hashes from getComposeHash and dumpAppCompose in
  @phala/cloud/utils change. Anything that stored or compared the old
  indented-format hash must recompute it.

### docs

- **js:** document GpuConfig shape on patchCvm ([ca738a2](https://github.com/Phala-Network/phala-cloud/commit/ca738a20a9363e0c7a275a5a33754df35e805c02))
- **js:** explain 465 recovery for updateCvmVisibility ([3e716cc](https://github.com/Phala-Network/phala-cloud/commit/3e716cccd55a3813cd13ec07820b062507750315))
- **js:** note that init_scripts takes slugs only ([7637765](https://github.com/Phala-Network/phala-cloud/commit/7637765217c53a002d7473b0871b9bf35ccb60f7))
- **js:** note the compose, create and update additions ([f76e73e](https://github.com/Phala-Network/phala-cloud/commit/f76e73edf28b12174236d8eb3126dc0caf9a5286))
- **js:** record CVM update contract changes in the upgrade notes ([b3c2370](https://github.com/Phala-Network/phala-cloud/commit/b3c237022015505a2d405dedd221b00f859a9f63))
- **sdk:** describe the credits fields of the current user ([cbb3501](https://github.com/Phala-Network/phala-cloud/commit/cbb35011c1018fa7856c3f6af0994dc407a31a81))
- **sdk:** record breaking changes in Go and JavaScript SDKs ([b174cf0](https://github.com/Phala-Network/phala-cloud/commit/b174cf016082397296da4494fedb2e504e0d1271))
- **sdk:** say what a suspended workspace means for its CVMs ([5694677](https://github.com/Phala-Network/phala-cloud/commit/56946773738a50828f29110dbbba880e2072ff08))

### feat

- **cli,js:** support GitHub Actions OIDC bearer auth ([bfa8db2](https://github.com/Phala-Network/phala-cloud/commit/bfa8db201781b83b03316a6bfc24c45099b479d4))
- **cli:** add deploy --no-pre-launch-script ([58e3447](https://github.com/Phala-Network/phala-cloud/commit/58e344772e2134bc0be734eb1749d8f133da7335))
- **js:** accept raw compose, init scripts, launch token and annotations on create ([2de7c4f](https://github.com/Phala-Network/phala-cloud/commit/2de7c4ff7793c79fceb20a825d98231570712759))
- **js:** add app launch token actions ([d8e2772](https://github.com/Phala-Network/phala-cloud/commit/d8e2772bd38dabd7e6da10d62be03e22f908fc12))
- **js:** add CVM annotation actions ([a9c3f64](https://github.com/Phala-Network/phala-cloud/commit/a9c3f6471495aa888ebf41d958c04c7457f97d81))
- **js:** add description to WorkspaceResponseSchema ([79b582b](https://github.com/Phala-Network/phala-cloud/commit/79b582b2052f17f6bf3b66e68a5788443ac00076))
- **js:** add getCvmInitScripts ([d0263e0](https://github.com/Phala-Network/phala-cloud/commit/d0263e010c73eb80a5a0cb31955631a6bd0029ae))
- **js:** add managed_env to CVM detail schemas ([5159a7e](https://github.com/Phala-Network/phala-cloud/commit/5159a7e74bd53e0705942e000939e7d80494aac5))
- **js:** add revokeCurrentApiToken action ([e3b7d17](https://github.com/Phala-Network/phala-cloud/commit/e3b7d17b778fccb996a2aa614c4534e35cb3ab7d))
- **js:** expose requires_gpu in available OS image variants ([2c2f94d](https://github.com/Phala-Network/phala-cloud/commit/2c2f94d42c213fe05221254e5f1dcdb51e69eaa6))
- **js:** same-path two-phase CVM create on POST /cvms ([0630966](https://github.com/Phala-Network/phala-cloud/commit/0630966277ea092d577f4db5691f6af1efbb0430))
- **js:** send compose merge patches and init scripts from patchCvm ([ea89dc7](https://github.com/Phala-Network/phala-cloud/commit/ea89dc7122b5b83a959346dffdc2c75b31ab75ff))
- **js:** support replica OS image selection ([eae695b](https://github.com/Phala-Network/phala-cloud/commit/eae695b70f5c6bdd986a69a452fa5202ebdb96cc))
- **js:** type the full app compose ([ad9cfeb](https://github.com/Phala-Network/phala-cloud/commit/ad9cfebe9aae4c27a3d2749d0862fe83c35ea6b7))
- **sdk:** add CVM SSH key get and update actions ([aec5cc2](https://github.com/Phala-Network/phala-cloud/commit/aec5cc2adf4d478b86462b5799de018839dd4384))
- **sdk:** add max_placeable_count to ProductGpuAvailability (R2-1) ([78d9c7d](https://github.com/Phala-Network/phala-cloud/commit/78d9c7d048bbddcff5ee27b0f4caf66b5a2c145c))
- **sdk:** add mr_config_id V3 helpers across JS, Python and Go ([e7d2f3a](https://github.com/Phala-Network/phala-cloud/commit/e7d2f3adc479b6a377d3b4efa405574fc00b58e2))
- **sdk:** carry GPU product requirement and product-scoped availability ([100dd56](https://github.com/Phala-Network/phala-cloud/commit/100dd5617ac70ba22f91e375752896e40946cac5))
- **sdk:** expose requires_gpu_count on the public instance type schema ([31adfeb](https://github.com/Phala-Network/phala-cloud/commit/31adfeb45ba884ef964c06aad1924f1a6743b246))
- **sdk:** expose unified OS image hardware support ([8e61cc8](https://github.com/Phala-Network/phala-cloud/commit/8e61cc8938c4eddef15f8abd052d838f3a026779))
- **sdks:** expose GPU rental renewal state ([b0f474b](https://github.com/Phala-Network/phala-cloud/commit/b0f474b3a742ee19d2d90188a9275385303a5d19))
- select creation nodes by physical name ([51be05b](https://github.com/Phala-Network/phala-cloud/commit/51be05b12d18cb3205ea5801d17f530f3f9f2df9))
- use node names for replicas and allowance checks ([a8009eb](https://github.com/Phala-Network/phala-cloud/commit/a8009ebafbc1c75ac57ce9bf972fb637d00432e6))

### fix

- **cli:** tighten CVM SSH key command output ([f969882](https://github.com/Phala-Network/phala-cloud/commit/f96988275d7d489439d1457d7c90825574912722))
- **js:** accept and preserve string manifest_version in app_compose ([dbdb704](https://github.com/Phala-Network/phala-cloud/commit/dbdb704579308dcae560cf99f311097f27652b89))
- **js:** accept null for the optional compose fields on create ([9b0e37c](https://github.com/Phala-Network/phala-cloud/commit/9b0e37c1b90ae8c9072c76e98a4c5cb501348b44))
- **js:** accept PATCH no_change without correlation_id ([6b41637](https://github.com/Phala-Network/phala-cloud/commit/6b4163737e271d3734503052cab8f1a5c5dc3f62))
- **js:** accept port_policy with the backend defaults left out ([55dfb85](https://github.com/Phala-Network/phala-cloud/commit/55dfb85d6228d1589c819116eaf94858f55b8c9f))
- **js:** accept rego: null in requirements.gpu_policy ([22556c4](https://github.com/Phala-Network/phala-cloud/commit/22556c4e328a42a2e57382edcccb6ffcaa27352f))
- **js:** avoid recursive bound action type inference ([f64fc54](https://github.com/Phala-Network/phala-cloud/commit/f64fc54001c06ab94a78d1a075fa59d6172ca4a8))
- **js:** bind actions and preserve versioned clients ([272a2be](https://github.com/Phala-Network/phala-cloud/commit/272a2bef4029fa8389fd2d66b8e50eb07b702a7e))
- **js:** export the backend-matching getComposeHash from the package root ([e6aa875](https://github.com/Phala-Network/phala-cloud/commit/e6aa875dc4ca964f8d86b3c9a8988f208a856726))
- **js:** hash app composes the way the backend serializes them ([83d644e](https://github.com/Phala-Network/phala-cloud/commit/83d644e28b9585e7ed4e45af6dfc847cf28a4235))
- **js:** hash app-compose with the backend's compact JSON ([216fe28](https://github.com/Phala-Network/phala-cloud/commit/216fe28a9d4e6ca09b44dc701c404e1c8af21d40))
- **js:** keep event listeners on withVersion clones ([5292a59](https://github.com/Phala-Network/phala-cloud/commit/5292a5985f53dbe0ea6cc0d89fa4afc2ffb43c96))
- **js:** move updateCvmVisibility to the unified PATCH endpoint ([31e9722](https://github.com/Phala-Network/phala-cloud/commit/31e97226c79e46d802f74f12ba984c16ba109b35))
- **js:** preserve watch stream and retry contracts ([77b5ac5](https://github.com/Phala-Network/phala-cloud/commit/77b5ac589749d53bbc88059ee821ba9a6fac96c2))
- **js:** send only accepted fields from updateCvmResources ([9412cc3](https://github.com/Phala-Network/phala-cloud/commit/9412cc342d86a4bf76127dcc5b0c9c716621f55d))
- **js:** send patchCvm gpus in the backend GpuConfig shape ([37752ab](https://github.com/Phala-Network/phala-cloud/commit/37752ab050fcab894e63f21e2641e2847bb3aa8a))
- prevent API key leaks across SDK redirects ([e3dbb83](https://github.com/Phala-Network/phala-cloud/commit/e3dbb834a7cc85ba031894df663e660b9ec0d815))
- **sdk:** accept manifest_version as numeric string from dstack 0.6.0+ ([bb15292](https://github.com/Phala-Network/phala-cloud/commit/bb152921c7228fc1f99dbd82c32708deb326448e))
- **sdk:** stop pinning the pubkey request to the node-keyed API ([c29470b](https://github.com/Phala-Network/phala-cloud/commit/c29470b2f7ae46754351f2177a4a5fb6daac5a81))
- **sdk:** use canonical resource identifiers for non-admin requests ([3f96e25](https://github.com/Phala-Network/phala-cloud/commit/3f96e25d68f47a3b28ccb6197088bb8e61eb40ab))
## [](https://github.com/Phala-Network/phala-cloud/compare/js-v0.3.0...js-v) (2026-07-25)

### ⚠ BREAKING CHANGE

- **sdk:** reject deprecated user_id/teepod_id/node_id CVM list filters

### feat

- add algorithm_version to DeviceIdEntry ([701ac00](https://github.com/Phala-Network/phala-cloud/commit/701ac0017acc5fb7851e285e27cc1e9ba7af05cd))
- add device_ids matrix to node schemas ([de36a3a](https://github.com/Phala-Network/phala-cloud/commit/de36a3af84b1f16abdadeada607d00843817e244))
- add kms_contract_id to CVM SDK schemas, deprecate kms_id ([16734b9](https://github.com/Phala-Network/phala-cloud/commit/16734b9d22c2e6584c3c320b64d2bd48cdcb5a2b))
- drop os_image_ids from DeviceIdEntry ([8509162](https://github.com/Phala-Network/phala-cloud/commit/8509162d47b0973333e6bb2526ec6ae5261c69aa))
- **js,cli:** add compose types and mr_config_id computation ([c5e321f](https://github.com/Phala-Network/phala-cloud/commit/c5e321fafd91d2063395a76b541cd2b72c8f41ff))
- **js:** add compose_unchanged and no_change status to SDK schemas ([33699d8](https://github.com/Phala-Network/phala-cloud/commit/33699d8c8d836ce94c2e09e1bf5d98635be6ac58))
- **js:** add disk_used_bytes and disk_total_bytes to CvmResourceUsageSchema ([5d5d385](https://github.com/Phala-Network/phala-cloud/commit/5d5d3855ed6197775a377a0133cdb0afa2333a4c))
- **js:** add resource_usage and events to CvmStatusSchema ([fbb4ee6](https://github.com/Phala-Network/phala-cloud/commit/fbb4ee6ff407b255616786113b093f1c177afcbd))
- **js:** declare billing_status and suspended_at on the workspace schema ([2fd4205](https://github.com/Phala-Network/phala-cloud/commit/2fd4205dd678c04909bba8f6ee0a41ee7977a0a8))
- **js:** expose CVM shutdown operation phase ([c9fdbd3](https://github.com/Phala-Network/phala-cloud/commit/c9fdbd3fd2d0abe2bcb7908782ac87f12089e9ec))
- **js:** expose mr_config_id in app attestations ([a1e7454](https://github.com/Phala-Network/phala-cloud/commit/a1e74547e8a38786f7aa5bf3aaca99de728e37d6))
- **js:** model CVM operation status as an object ([1c4292a](https://github.com/Phala-Network/phala-cloud/commit/1c4292a7b219b87482c4cfd68f7fe08b64f4d623))
- **sdk/cli:** surface KMS contract verification anchors in on-chain detail ([35a48a3](https://github.com/Phala-Network/phala-cloud/commit/35a48a3a81a4d762cb3a7b49bdcddfb196fd6db1))
- **sdk:** add hourly_rate, billing_interval, gpu_rental_order to CVM v20260121 ([0f665eb](https://github.com/Phala-Network/phala-cloud/commit/0f665ebaa68158804a835488be4dd76cf1708895))
- **sdk:** contract-centric KMS API, default to version 2026-06-23 ([0fb89e2](https://github.com/Phala-Network/phala-cloud/commit/0fb89e23c2c7a62bca6ef7f32649d06c9eabf2e4))

### fix

- **cli:** surface request details in API errors ([c53a329](https://github.com/Phala-Network/phala-cloud/commit/c53a329b4cfa3027e05d27c7e3ed5bb8e0fbbfbb))
- **cli:** verify KMS env encryption pubkeys ([0300d64](https://github.com/Phala-Network/phala-cloud/commit/0300d645970198ca08530caa724d3651a6eb833b))
- **js:** correct kms_info.chain_id type in app attestation schema ([f11735e](https://github.com/Phala-Network/phala-cloud/commit/f11735e927f1f006e36622dffdb3d9b88a81a607))
- **js:** render dict/array StructuredErrorDetail values as JSON ([90d4f0b](https://github.com/Phala-Network/phala-cloud/commit/90d4f0bdbdaf3c5b551cfa7d3db3a58d75a88114))
- **js:** type kms_info.chain_id as number in app attestation schema ([c403f86](https://github.com/Phala-Network/phala-cloud/commit/c403f8648dd0ceda2d1b6f14b1cb0fe61e3afc0d))
- **js:** update provision assertions for the compose_unchanged default ([ced4741](https://github.com/Phala-Network/phala-cloud/commit/ced4741e9676a1fd38342fcf654a556d3dcfa973)), closes [#468](https://github.com/Phala-Network/phala-cloud/issues/468)
- **sdk:** reject deprecated user_id/teepod_id/node_id CVM list filters ([399cea5](https://github.com/Phala-Network/phala-cloud/commit/399cea5a56054f7566b36ba6f950e4e8eb4bfeef))

### refactor

- **sdk:** migrate updateCvmResources to unified PATCH /cvms/{id} ([c881889](https://github.com/Phala-Network/phala-cloud/commit/c8818894012f318d82b1230e113c53c0cb42f81e))
## [0.3.0](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.10...js-v0.3.0) (2026-06-02)

### fix

- **js:** add version-based schema selection for versioned action responses ([d96f402](https://github.com/Phala-Network/phala-cloud/commit/d96f402353cbbd6557c14908c6d2ba795dab28b7))
- **js:** regenerate CHANGELOG with correct per-package path filter ([bdbcf9c](https://github.com/Phala-Network/phala-cloud/commit/bdbcf9c029e251944eff43823de555a37b436f46))
## [0.2.10](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.9...js-v0.2.10) (2026-06-02)

### feat

- add McDonald's China MCP template (#280) ([7c0c815](https://github.com/Phala-Network/phala-cloud/commit/7c0c815f1a76c15c5a960a514948f0dabc7d5d78)), closes [#280](https://github.com/Phala-Network/phala-cloud/issues/280) [#1449](https://github.com/Phala-Network/phala-cloud/issues/1449)
- add versioned CVM hashid SDK schemas ([b5b3766](https://github.com/Phala-Network/phala-cloud/commit/b5b376620be08e1efbcb26f1ce78fd71bef90544))
- expose latest CVM hashid schemas ([d317ebf](https://github.com/Phala-Network/phala-cloud/commit/d317ebf8acb4a1b53d5c080725af07a2a700d2a5))
- expose request IDs on structured errors ([adcc644](https://github.com/Phala-Network/phala-cloud/commit/adcc6444cf35a993bb37a36ae166e2d4b9b25f50))
- **js:** add CVM create resource graph ([f229758](https://github.com/Phala-Network/phala-cloud/commit/f229758f8f895ec870664749dbf098d0f624c837))
- **js:** add pre-launch script upgrade-status and upgrade actions ([dd5dbb3](https://github.com/Phala-Network/phala-cloud/commit/dd5dbb3cd0928edb9f226918a8f7eb6f584b3f9b))
- **js:** add TCB identity fields to AppAttestationInstanceSchema ([087d36d](https://github.com/Phala-Network/phala-cloud/commit/087d36de8a7575bd2bbd06c70bb40d484e3421c1))
- **js:** bump default request timeout to 60s ([0b6e022](https://github.com/Phala-Network/phala-cloud/commit/0b6e0227c392106f9f8fd7a24aca884b867c759e))
- **js:** expose workspace avatar URL ([35236c5](https://github.com/Phala-Network/phala-cloud/commit/35236c5c5a87a733dfa26dae45569d332d78a902))
- **js:** support app instance names ([4839715](https://github.com/Phala-Network/phala-cloud/commit/48397154b13361d10653084f0df64e03aec71aae))
- **types:** add port_policy field to LooseAppCompose ([bbdc704](https://github.com/Phala-Network/phala-cloud/commit/bbdc704af2112332454cf84faf9a2ec08db931d6))
- version CVM create resource hashid schemas ([f34d2c7](https://github.com/Phala-Network/phala-cloud/commit/f34d2c7e69d4b4a939477d28278acd3e6545c4d2))

### fix

- accept versioned IDs in legacy CVM schemas ([0b91912](https://github.com/Phala-Network/phala-cloud/commit/0b91912eacbe7e08a86426575d6340cf8ab23094))
- align CVMInfo schemas with hashid responses ([49ba6fd](https://github.com/Phala-Network/phala-cloud/commit/49ba6fd53d6ee73ed4d429ea5957d6e4c6f5e71b))
- allow nullable CVM IDs in instance refresh results ([5c22c18](https://github.com/Phala-Network/phala-cloud/commit/5c22c18f07a0ae5a7d383eb41ab3ffeca11e76a0))
- drop minimal app response schema ([24617ff](https://github.com/Phala-Network/phala-cloud/commit/24617ffe55dabaeb96981090b7a42859597899ef))
- **js:** pass through unknown keys on provision compose_file ([409bbca](https://github.com/Phala-Network/phala-cloud/commit/409bbcad38cd5b088cfb4964228a777700409d4c))
- **js:** shorten timeout message and expose code on PhalaCloudError ([4966c1e](https://github.com/Phala-Network/phala-cloud/commit/4966c1eb949f67e22725818f534999cd670c4c69))
- **js:** stop rewriting node_id to teepod_id on provision ([c267fec](https://github.com/Phala-Network/phala-cloud/commit/c267fece644b054990260edf0286d9f7adaca5c4)), closes [#1449](https://github.com/Phala-Network/phala-cloud/issues/1449)
- **js:** surface friendly error for request timeouts ([8c367fd](https://github.com/Phala-Network/phala-cloud/commit/8c367fdd327945b2f944802455591614c6f24665))
- use hashed CVM IDs in schemas ([0268fa0](https://github.com/Phala-Network/phala-cloud/commit/0268fa0bf24d2d7449e2e338e42a484973bd46f2))

## [0.2.9](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.8...js-v0.2.9) (2026-04-17)

### feat

- **sdk,cli:** add POST /apps/{app_id}/instances support ([80498ab](https://github.com/Phala-Network/phala-cloud/commit/80498ab02f56610a21cbbc807b92d878304a1eb2))

## [0.2.8](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.7...js-v0.2.8) (2026-04-10)

## [0.2.7](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.6...js-v0.2.7) (2026-04-10)

### feat

- add compose_hash_registered to provision response schema ([be02cf9](https://github.com/Phala-Network/phala-cloud/commit/be02cf903d1219c63693d2e355ea86114bdf4841))

### fix

- **js:** update addComposeHash test mock for owner pre-check ([456ce00](https://github.com/Phala-Network/phala-cloud/commit/456ce0022f23e315e6e0b06341026fa1ec1a73c0))
- parse StructuredError details array in 465 error handlers ([50129dc](https://github.com/Phala-Network/phala-cloud/commit/50129dcc87803e979fde0d624f3187e0547a5aca))
- preserve StructuredError response body in error conversion ([ae7eecc](https://github.com/Phala-Network/phala-cloud/commit/ae7eecc487ea1c6f0892b383e2a22e41e0e6593d))
- **sdk:** chain resolution, owner pre-check, and ABI error definitions ([0c6a50c](https://github.com/Phala-Network/phala-cloud/commit/0c6a50c7fc57370ecb61359f34f04210c645ca18))

### refactor

- add transaction progress logging and RPC transport timeouts ([29849a2](https://github.com/Phala-Network/phala-cloud/commit/29849a283025fe74543254e75afae888ab29f848))

## [0.2.6](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.5...js-v0.2.6) (2026-03-27)

### feat

- add is-allowed API to JS, Python, and Go SDKs ([1fa61f0](https://github.com/Phala-Network/phala-cloud/commit/1fa61f0581ce111213f721f1c2d2f4744c3c2f00))
- add structured error codes and idempotency support across all SDKs ([2dd6d0b](https://github.com/Phala-Network/phala-cloud/commit/2dd6d0bae4d5fd7acdef551c3c9bf507ac1b0e4e)), closes [#1041](https://github.com/Phala-Network/phala-cloud/issues/1041)
- display on-chain status in --prepare-only output ([f98f614](https://github.com/Phala-Network/phala-cloud/commit/f98f6149f13b9452099e23409964dcedbfb82ff7))
- **js-sdk:** add webhook signature verification via @phala/cloud/webhook ([3544694](https://github.com/Phala-Network/phala-cloud/commit/3544694efbd70a7f2cbd123b2ca92ccbf3c99428))
- **js,cli:** add on-chain prerequisite checks and improve update flow ([d3209e1](https://github.com/Phala-Network/phala-cloud/commit/d3209e1fd2b0be61455f5ec69de64a7919b1b7e2))
- **js:** add patchCvm and confirmCvmPatch for unified PATCH /cvms/{id} ([30cabaf](https://github.com/Phala-Network/phala-cloud/commit/30cabaf7084e72dbda656504d9f4359db95e2a16))
- **sdk:** add prepareOnly support to patchCvm and new commitCvmUpdate action ([38d6bf4](https://github.com/Phala-Network/phala-cloud/commit/38d6bf40b9209f4fcfae70fcc4c5db2d0de379e8))

### fix

- **js,cli:** add missing files and fix compose hash tx verification ([7656a45](https://github.com/Phala-Network/phala-cloud/commit/7656a459ced2843a03146d6757fd019ede2f1f53))
- **js:** handle FormData Content-Type in post/put/patch methods ([68d77ef](https://github.com/Phala-Network/phala-cloud/commit/68d77ef29a865c4cf8fb8dd91afc703064dac416))
- **js:** send empty body in confirmCvmPatch instead of undefined ([a228001](https://github.com/Phala-Network/phala-cloud/commit/a22800121b6d4db6fa719864f8775cd70c28801d))
- **js:** use toMatchObject for viem Chain comparisons in tests ([5b5d00c](https://github.com/Phala-Network/phala-cloud/commit/5b5d00c0b8f32d8147e2d784e9a10ad7fcaf152e))

## [0.2.5](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.4...js-v0.2.5) (2026-03-14)

### docs

- **js:** fix ETHEREUM typo in provision example ([15c3940](https://github.com/Phala-Network/phala-cloud/commit/15c394024467085491438fa5a52d0a1eafb565bf))

### feat

- add device management blockchain actions to SDK and CLI ([290ca2a](https://github.com/Phala-Network/phala-cloud/commit/290ca2a8d4b246b8d9d4b87281132bf573128989))
- add getAppAttestation action for app-level attestation API ([4d534e9](https://github.com/Phala-Network/phala-cloud/commit/4d534e91bb3a845ab4a13549bb271f51bf85bc21))
- add getAppDeviceAllowlist SDK action ([9b6fbf4](https://github.com/Phala-Network/phala-cloud/commit/9b6fbf4553a03308fc36783e7911806dd10b9624))
- add os-images listing, kms on-chain detail to SDK and CLI ([9fe5c9a](https://github.com/Phala-Network/phala-cloud/commit/9fe5c9a845ca6c46d3c8777eeb8eec50476a396b))
- **cli,sdk:** add --fs option to deploy command for filesystem selection ([716723d](https://github.com/Phala-Network/phala-cloud/commit/716723d5e6a4ca3f443ee073dc8f74c44af162d6))
- export attestation Zod schemas for frontend reuse ([cbd3245](https://github.com/Phala-Network/phala-cloud/commit/cbd3245bec7448790b4016816cca20ac1bb0c56c))
- **js-sdk:** add instance-id refresh actions and v20260121 field ([038810a](https://github.com/Phala-Network/phala-cloud/commit/038810a87350a00c719c430091b2a1882aed031b))
- **js:** add confidential_models_enabled to WorkspaceResponseSchema ([6a8b924](https://github.com/Phala-Network/phala-cloud/commit/6a8b9244d103a5fafdec931270d45259780666ea))
- **kms:** simplify CLI output and include device node names ([e48019c](https://github.com/Phala-Network/phala-cloud/commit/e48019cb972c96c049aadc2e285f4b3a06de0c14))
- query and display contract owner in allow-devices list ([37fe2e1](https://github.com/Phala-Network/phala-cloud/commit/37fe2e124880f59b3e9bb0087cafb71b350781f5))
- **sdk:** add replicateCvm action for CVM scaling ([1cb8203](https://github.com/Phala-Network/phala-cloud/commit/1cb820395a9d835146a034aa33f18062a6c8db40))

### fix

- **js-sdk:** add listed field to CvmInfoV20260121Schema ([a85adaf](https://github.com/Phala-Network/phala-cloud/commit/a85adaf3e650a6af41c27d50748a1a117f29037b))
- make base_image optional in VMSchema ([043b81b](https://github.com/Phala-Network/phala-cloud/commit/043b81b6be0662d195b202cc28b08fc249f0ceaf))
- replace event scanning with readContract for device allowlist ([fb2a4b2](https://github.com/Phala-Network/phala-cloud/commit/fb2a4b275912d4bd2931c1b12d3b5b1368a26458))
- replay events chronologically in getAllowedDevices ([cccb120](https://github.com/Phala-Network/phala-cloud/commit/cccb120b9af2651e1468d98862bd0a7b713b1a59))

### perf

- use multicall for batch device allowlist checks ([4fb338f](https://github.com/Phala-Network/phala-cloud/commit/4fb338f0f7e383fdfee016e02712075c22ae3af0))

## [0.2.4](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.3...js-v0.2.4) (2026-02-25)

### feat

- **sdk+cli:** add SSH key and CVM runtime-config commands ([692321a](https://github.com/Phala-Network/phala-cloud/commit/692321a05bacdbc4da9bcfbc9b82ab8fcfc9d25a))
- **sdk:** add create, delete, and sync SSH key actions ([a688f29](https://github.com/Phala-Network/phala-cloud/commit/a688f2909932500be88ac238d5fcb894f7af98d6))

## [0.2.3](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.2...js-v0.2.3) (2026-02-07)

### feat

- add 200KB size limit for compose file + pre-launch script ([fe45765](https://github.com/Phala-Network/phala-cloud/commit/fe4576593cc08c2576e4c91d1c2b6b68cb3b9601))
- add profile field to app schemas and getAppFilterOptions action ([cf3c2eb](https://github.com/Phala-Network/phala-cloud/commit/cf3c2eb2e1ddc1b9984484630bc603e48f48aafb))
- add public_tcbinfo to update visibility action ([39cfd3f](https://github.com/Phala-Network/phala-cloud/commit/39cfd3f0c5f0628d8c13a25fb99a400a32cecb06))

### fix

- rename teepod_name to node in get_app_list action ([f863436](https://github.com/Phala-Network/phala-cloud/commit/f8634367fb5b03eb3f84877b56c8e914dc03fd55))

### refactor

- **js:** add revision_id to app revisions and use revisionId for detail ([8d72149](https://github.com/Phala-Network/phala-cloud/commit/8d72149e69a71bfc11eb35c2240753b4ecc014b7))

## [0.2.2](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.1...js-v0.2.2) (2026-01-31)

### feat

- **sdk-js:** add is_default to workspaces response schema ([85996b3](https://github.com/Phala-Network/phala-cloud/commit/85996b395c5fa7efdfe37dbf1a300964d4d441fd))
- use workspace slug as profile name, add profiles command, update default API dom ([5c150a0](https://github.com/Phala-Network/phala-cloud/commit/5c150a024d575414e60d6ead26f19a1fc9eaad4a))

### refactor

- sync NodeRef schema from backend ([f699002](https://github.com/Phala-Network/phala-cloud/commit/f699002fc24785c58cfa0452c0ab151d6c661117))

## [0.2.1](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.1-beta.4...js-v0.2.1) (2026-01-31)

### feat

- add standalone patch api for docker compose & prelaunch script ([efc9a05](https://github.com/Phala-Network/phala-cloud/commit/efc9a052c2fb0b4cf6eedce628c81ef86826fa4d))
- add validate rule to cvm name when creating cvm ([92138c0](https://github.com/Phala-Network/phala-cloud/commit/92138c0de0021aa06e597aa321c9a293bb078e2a))
- **js:** add batch CVM status action ([e99e0d8](https://github.com/Phala-Network/phala-cloud/commit/e99e0d86b79b9cf871f58d0e878a569e4808d6bc))
- **js:** add workspace nodes and quotas API ([2adf971](https://github.com/Phala-Network/phala-cloud/commit/2adf971646d0b628ad68e9a07a28b98bba02e88d))
- **sdk:** add apps API actions and fix versioned client types ([3ee04e9](https://github.com/Phala-Network/phala-cloud/commit/3ee04e9611047a47890e852bdf6f3244fd457c98))
- **sdk:** add generic request methods with full response support ([b15c2c6](https://github.com/Phala-Network/phala-cloud/commit/b15c2c627ece4472edf1ecb8a877cd619808e662))
- **sdk:** add versioned API client with type-safe return types ([4378e37](https://github.com/Phala-Network/phala-cloud/commit/4378e373966efbd72d987d399e0f7c9136c2d9dd))
- unify name convention across cli & sdk ([9f0d1e5](https://github.com/Phala-Network/phala-cloud/commit/9f0d1e5d5f7b600a1c963816ce38bd1b402885ef))
- update cvm_id ([a66bc1f](https://github.com/Phala-Network/phala-cloud/commit/a66bc1fe4a42dd01ef3f1548e54562eb5541e193))

### fix

- api path for batch cvm status query ([5764b05](https://github.com/Phala-Network/phala-cloud/commit/5764b05be417e568f91b88235d7f1511b62b4724))
- **deploy:** default public logs/sysinfo to true in CLI ([4576dea](https://github.com/Phala-Network/phala-cloud/commit/4576dea806d559fcc30ae74c6f38796141d2ce2d))
- **js:** expose instance_type in CVM response ([0c30066](https://github.com/Phala-Network/phala-cloud/commit/0c300668e821a58d30cceff5dff264dcbedbddee))
- **js:** restore BaseClient request* methods to match Client interface ([5123018](https://github.com/Phala-Network/phala-cloud/commit/5123018f01025e7dfaa5ea6d3986275de9e495b8))
- migrate URLs from cloud.phala.network to cloud.phala.com ([cd48ed4](https://github.com/Phala-Network/phala-cloud/commit/cd48ed4a69ffc3bd4f4c8483946cf21c2b5d38a6))
- **schema:** add fallback defaults for deprecated CVM fields ([6d3b934](https://github.com/Phala-Network/phala-cloud/commit/6d3b93425d6634dc11d7337cdd6d0a44a68f4f0a))
- **sdk,cli:** send update_env_vars flag when updating CVM env vars ([26077d1](https://github.com/Phala-Network/phala-cloud/commit/26077d17e418182d96b995e23e26a48da697d3ea))
- **sdk:** add missing kms_info field to ProvisionCvmSchema ([6fc3b6a](https://github.com/Phala-Network/phala-cloud/commit/6fc3b6aa9d0c733ad2394108e388ebb907324e22))
- **sdk:** smart default for instance_type to allow vcpu/memory params to work ([9f0780d](https://github.com/Phala-Network/phala-cloud/commit/9f0780d892d43bcb354a5ada1b8edf7c2912e0fc))
- **test:** update e2e test assertions to match schema changes ([8cc1ac3](https://github.com/Phala-Network/phala-cloud/commit/8cc1ac354d1a5c0eaafa5cccaeb8434dab36d4b6))
- typing ([8588ac2](https://github.com/Phala-Network/phala-cloud/commit/8588ac2760122f2a5aeea460a47c1b91b10f0249))
- upgrade CLI to API version 2026-01-21 ([9a92b54](https://github.com/Phala-Network/phala-cloud/commit/9a92b54038daba79f9e54e6e6c42c37744031d5c))

### refactor

- **auth:** update v20260121 schema to remove sensitive fields and add avatar support ([7543c21](https://github.com/Phala-Network/phala-cloud/commit/7543c21943537d7f0797d9661e5f8d6233bf7a8e))
- **cli:** unify error handling with SDK's ResourceError ([fd815b1](https://github.com/Phala-Network/phala-cloud/commit/fd815b13a241a1c22d0c59ae24f99cfec8828712))
- extract auth schemas into credentials module and fix CLI type safety ([21a545b](https://github.com/Phala-Network/phala-cloud/commit/21a545b3901c80a203372195358cbcb37dcfad5f))
- **js:** simplify versioned response types and add withVersion method ([b952770](https://github.com/Phala-Network/phala-cloud/commit/b9527706568c288ba36e5d14e159503dac75c5f0))

## [0.2.1-beta.4](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.1-beta.2...js-v0.2.1-beta.4) (2025-11-12)

### feat

- add smart CVM ID format detection and normalization ([da007bd](https://github.com/Phala-Network/phala-cloud/commit/da007bd4e9b9156968158bdecb9a9a1c264a532f))
- added support for custom nonce & app-id on provisioning ([da7c944](https://github.com/Phala-Network/phala-cloud/commit/da7c944eba3520ff68a7ece253f93c883b9364ec))
- added transaction_hash to update_cvm_envs ([6789070](https://github.com/Phala-Network/phala-cloud/commit/678907042de1336c3c48a7f7b0fb37504c6bc7b1))
- added updateCvmEnvs action ([87b1f14](https://github.com/Phala-Network/phala-cloud/commit/87b1f146dc0ab757bf8410038e71879483612e03))
- **js:** export SUPPORTED_API_VERSIONS ([be627f9](https://github.com/Phala-Network/phala-cloud/commit/be627f9f1540fdab72990a1ed9eac13ab9c3cec7))

### fix

- make sigstore happier ([58b8063](https://github.com/Phala-Network/phala-cloud/commit/58b8063f78a21cdd8e70a5985081d524fa789db6))

## [0.2.1-beta.2](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.1-beta.1...js-v0.2.1-beta.2) (2025-11-10)

### feat

- adjust the cvm state schema ([9900535](https://github.com/Phala-Network/phala-cloud/commit/990053566103adfd9924d5ffd68b8032b32f9384))
- example script deploy-gpu-instance.ts ([ea429b2](https://github.com/Phala-Network/phala-cloud/commit/ea429b290a8985338ded6420931674e09ecd9a4a))
- update @phala/dstack-sdk to 0.5.7 ([ed0e0cf](https://github.com/Phala-Network/phala-cloud/commit/ed0e0cf24443b162f49ef2a083918bf26878ac2c))

### fix

- provision CVM argument signature is incorrect ([cbee5db](https://github.com/Phala-Network/phala-cloud/commit/cbee5db03178250db9d147f8879a841dcdb82ca3))

## [0.2.1-beta.1](https://github.com/Phala-Network/phala-cloud/compare/js-v0.2.0...js-v0.2.1-beta.1) (2025-11-10)

### feat

- added list instance types API ([b1f3294](https://github.com/Phala-Network/phala-cloud/commit/b1f3294788705a647a52a226d535763c044e1fd0))
- added parser for structured error ([71d5e45](https://github.com/Phala-Network/phala-cloud/commit/71d5e453de557099c48cb3faf0f2d50938d997fe))
- adjust cvm provision API & deploy API schemas ([f42fccf](https://github.com/Phala-Network/phala-cloud/commit/f42fccfc029e02b5d65ae1c8643d24984e8283b9))
- improve error message & fix linting ([cc177ff](https://github.com/Phala-Network/phala-cloud/commit/cc177ff923a499fee05b9f18fc3199bf2569a66e))
- update deploy script example ([a6806a5](https://github.com/Phala-Network/phala-cloud/commit/a6806a5cb028044376c548309073654ac988a037))

### fix

- FastApiValidationErrorItem not parsed correctly ([6d696c7](https://github.com/Phala-Network/phala-cloud/commit/6d696c7021a98ab748b1a85dde62518c494e6f3a))
- provision cvm schema ([031fc32](https://github.com/Phala-Network/phala-cloud/commit/031fc3242fd7fa5f894f319ea613f891b104cca9))
- when provisioning compose_file.name is optional ([0259de0](https://github.com/Phala-Network/phala-cloud/commit/0259de0408507368d378610f7bf84b63dd72f6dc))

## [0.2.0](https://github.com/Phala-Network/phala-cloud/compare/js-v0.1.2...js-v0.2.0) (2025-11-05)

### feat

- added actions get_available_os_images and update_os_image ([95e5688](https://github.com/Phala-Network/phala-cloud/commit/95e5688c14f9451791fd8b59bef6950a5e326652))
- added getCvmState & safeGetCvmState ([fc791ac](https://github.com/Phala-Network/phala-cloud/commit/fc791acc28834f1255b5a8def32494cc128935cf))
- added next-app-ids API ([26d9dfc](https://github.com/Phala-Network/phala-cloud/commit/26d9dfce02e29f80bf572aff1268e60db314d580))
- experimental watchCvmState implementation ([ce316d9](https://github.com/Phala-Network/phala-cloud/commit/ce316d9d3af9c865c7b27471a8844f5d8e025485))
- improve type inference for define-action ([e32a71c](https://github.com/Phala-Network/phala-cloud/commit/e32a71c3dd6d4460bcd06c7761da17124b70676a))

## [0.1.2](https://github.com/Phala-Network/phala-cloud/compare/js-v0.1.1...js-v0.1.2) (2025-10-29)

### docs

- added api versioning docs ([443f71c](https://github.com/Phala-Network/phala-cloud/commit/443f71c7873eae7fc81e6760b716614edcc55f7f))

### feat

- **sdk:** redesign errors & added event emitter support ([c2036fa](https://github.com/Phala-Network/phala-cloud/commit/c2036fa6a87587269c516538ea9573bed7596f9a))

### fix

- **cvms:** include update_env_vars in compose file update request body ([f3eb2cd](https://github.com/Phala-Network/phala-cloud/commit/f3eb2cd40ae7515e5e26fd8543e088da780d579c))
- error check in define-action ([ed8b8b9](https://github.com/Phala-Network/phala-cloud/commit/ed8b8b9578bd4b213b0a7bfdd457c8108af0b466))

## [0.1.1](https://github.com/Phala-Network/phala-cloud/compare/js-v0.1.1-beta.3...js-v0.1.1) (2025-10-24)

### feat

- attach getHash & toString to AppCompose object ([d013f99](https://github.com/Phala-Network/phala-cloud/commit/d013f99ac269a5bea196c801104e1868fcaa91df))
- export utils function in get_compose_hash ([4c4c5fc](https://github.com/Phala-Network/phala-cloud/commit/4c4c5fcce1c2cfe2aaaad48f7539512d220e4621))
- remove autofillComposeFileName for provision_cvm ([853028e](https://github.com/Phala-Network/phala-cloud/commit/853028e67281adf1db26c92400f6b97f4b8c0f24))

## [0.1.1-beta.3](https://github.com/Phala-Network/phala-cloud/compare/js-v0.1.1-beta.2...js-v0.1.1-beta.3) (2025-10-15)

### feat

- added all new actions to decorated client ([5f96a36](https://github.com/Phala-Network/phala-cloud/commit/5f96a361e7215ef0cfd9216bb7c7cdc08b405bb6))
- added cvm operations ([1b3dd21](https://github.com/Phala-Network/phala-cloud/commit/1b3dd21e3eaa0408cc12417ee29687e9f648defb))
- added schema CvmId ([c15b115](https://github.com/Phala-Network/phala-cloud/commit/c15b115d4d424fe6f521e571c8184c8b70bad2a4))
- cvm query actions ([6281c4f](https://github.com/Phala-Network/phala-cloud/commit/6281c4f3d23acd02bccd421a4ac0498015215b35))
- CVM Update Operations ([0faf460](https://github.com/Phala-Network/phala-cloud/commit/0faf460840545f396d66b9221d0388bdec748a44))
- optimized for CvmLegacyDetailSchema & added VMSchema ([7f8a1ad](https://github.com/Phala-Network/phala-cloud/commit/7f8a1ada619ad892911257cc90a57ba5a58d7c93))

### fix

- API request payload structure & adjust schemas ([b18db5e](https://github.com/Phala-Network/phala-cloud/commit/b18db5ec3c28b92509ffec985f89a3bb7062cd74))

### refactor

- using the new CvmId in get_cvm_info & get_cvm_compose_file ([728ac08](https://github.com/Phala-Network/phala-cloud/commit/728ac08281385cf9d88f0b0554a9923326a65119))

## [0.1.1-beta.2](https://github.com/Phala-Network/phala-cloud/compare/js-v0.1.1-beta.1...js-v0.1.1-beta.2) (2025-10-13)

### docs

- update code examples ([4476b29](https://github.com/Phala-Network/phala-cloud/commit/4476b2935a3e0c778865698c47c0082b99795a8c))

### feat

- improve type hints for the decorated client ([32c03cf](https://github.com/Phala-Network/phala-cloud/commit/32c03cf181d06c6fa2f7f8e7d3688cf7403d9c33))

### refactor

- **js:** simplify package exports and add createBaseClient ([d7e1c97](https://github.com/Phala-Network/phala-cloud/commit/d7e1c976b61c8b7b0f127e2913c375e4d07d59c4))

## [0.1.1-beta.1](https://github.com/Phala-Network/phala-cloud/compare/js-v0.0.12...js-v0.1.1-beta.1) (2025-10-13)

### feat

- added client.extend ([3830d9c](https://github.com/Phala-Network/phala-cloud/commit/3830d9c1e9c9592fa4f84b2810386d0167285787))
- added new factory function createClient ([067a5bf](https://github.com/Phala-Network/phala-cloud/commit/067a5bfb4f09f84cc32ffc39068699b1e59d11d5))
- define_action accepts override return type ([d775fff](https://github.com/Phala-Network/phala-cloud/commit/d775fff2ae026555b8618c9bf97212b0fb81ffd1))
- **js:** added defineAction ([3953e3b](https://github.com/Phala-Network/phala-cloud/commit/3953e3bb7fbdf8d00e54655fd82c8a5378abd446))
- override return types for kms ([c00815b](https://github.com/Phala-Network/phala-cloud/commit/c00815b788d05d9f71d9d445df188e993a660747))

### fix

- broken type inference compatible ([1fcdea6](https://github.com/Phala-Network/phala-cloud/commit/1fcdea6f6d1a2214d1544d052914c52f1f337b9c))
- override return type for getCvmInfo ([87311f2](https://github.com/Phala-Network/phala-cloud/commit/87311f25b22adea6044d067f05b6ca887aa14790))
- type inference ([cb2a319](https://github.com/Phala-Network/phala-cloud/commit/cb2a3191f78b39dfc0e0f4b81370e0b900b59711))

### refactor

- get_current_user with defineAction ([6774c30](https://github.com/Phala-Network/phala-cloud/commit/6774c300a5546153c4311d38c608ceb3ace414e6))
- refcator all actions & typing ([db2fe40](https://github.com/Phala-Network/phala-cloud/commit/db2fe403881d49294afd0fa67a6981b0c3211bf2))
- reorganized action functions ([017c62c](https://github.com/Phala-Network/phala-cloud/commit/017c62c88ccd58df0f21c3f78c0f97fd7c567d68))
- **test:** consolidate action tests and reduce duplication ([99659bd](https://github.com/Phala-Network/phala-cloud/commit/99659bd4e383f2839ba22b344d47b6787d5e2239))

## [0.0.12](https://github.com/Phala-Network/phala-cloud/compare/57cb8ef05d2227ee6f9fb9135aa9f1ff5dfbd021...js-v0.0.12) (2025-10-11)

### doc

- add action functions development guide ([1637f68](https://github.com/Phala-Network/phala-cloud/commit/1637f685ec7d3465bec848cb308959fba3bae661))

### docs

- @phala/dstack-sdk 0.5.2 ([aee3b77](https://github.com/Phala-Network/phala-cloud/commit/aee3b770dd6131fa0c018188d57619ef7ee3c582))
- update action-functions-guide ([69ad4c9](https://github.com/Phala-Network/phala-cloud/commit/69ad4c9b0b0a51c578a2f2dbca0dc1a663bf0faf))
- update action-functions-guide ([d58e4fe](https://github.com/Phala-Network/phala-cloud/commit/d58e4feefab30438832f4090d5f6720b295d3ed7))

### feat

- **actions:** add_compose_hash ([f13e3ee](https://github.com/Phala-Network/phala-cloud/commit/f13e3eeb41024844a7fd4de0c39db5d3b1adb08c))
- **actions:** commit_cvm_compose_file_update ([1bc4acc](https://github.com/Phala-Network/phala-cloud/commit/1bc4acc28867de4ce1d3b45b90767db0447557eb))
- **actions:** commit_cvm_provision ([8dd5de4](https://github.com/Phala-Network/phala-cloud/commit/8dd5de41470e920834d3fd91bc42d7a6a024cfa2))
- **actions:** deploy_app_auth ([dffaec2](https://github.com/Phala-Network/phala-cloud/commit/dffaec229a8fbc8569a977d0aee336343d8f199e))
- **actions:** get_available_nodes ([598c3fb](https://github.com/Phala-Network/phala-cloud/commit/598c3fb310110ae9bc671e60d2f0a23cd4fa5909))
- **actions:** get_current_user ([45f8725](https://github.com/Phala-Network/phala-cloud/commit/45f8725fee5138263fb1b4e3e589440219f7f64f))
- **actions:** get_cvm_compose_file ([db69691](https://github.com/Phala-Network/phala-cloud/commit/db6969167756942b19d04d703b4a6d51b308ca08))
- **actions:** provision_cvm ([975e767](https://github.com/Phala-Network/phala-cloud/commit/975e76734deae234776886bea5e895dd42d89988))
- **actions:** provision_cvm_compose_file_update ([65f2058](https://github.com/Phala-Network/phala-cloud/commit/65f2058eb8a2db6fad308273a162bee8297d3900))
- add debug & debug logging ([00031a7](https://github.com/Phala-Network/phala-cloud/commit/00031a726eb2dfa15b2dcaf1f78884689ec25d03))
- added default_kms & kms_list to get_available_nodes & added example ([9ce56d5](https://github.com/Phala-Network/phala-cloud/commit/9ce56d510c46c79ee4af765dbe9b2fbd97f95a2f))
- added listInstanceTypes ([a21b36f](https://github.com/Phala-Network/phala-cloud/commit/a21b36fe698ea253d66a70eb094a098002ee8cb8))
- added support for browser scenario. ([d278f44](https://github.com/Phala-Network/phala-cloud/commit/d278f448b61cfbf6ca3da62d964a71371e7ca592))
- added update_env_vars flag for app compose update ([fc05423](https://github.com/Phala-Network/phala-cloud/commit/fc054238d1b92fb4762b0513cb3259efa5a52087))
- added x-phala-version to headers. ([754c313](https://github.com/Phala-Network/phala-cloud/commit/754c3136b86b4a69da974bc40d4257e83f6c29e6))
- apis for CVM deploy & update ([d9ee4a0](https://github.com/Phala-Network/phala-cloud/commit/d9ee4a08273d7966793ff07551a8706cd0c460e9))
- combined deploy & update in one example. ([955581b](https://github.com/Phala-Network/phala-cloud/commit/955581bcde0f20c14f1786efd7ec25d53afc7afc))
- cvm list & get info APIs ([300a04b](https://github.com/Phala-Network/phala-cloud/commit/300a04b32e11f3aea30a5cea5c63d4c94e1b91f1))
- **js:** env var support & test isolation for client config ([bd45b71](https://github.com/Phala-Network/phala-cloud/commit/bd45b71b48c94a5ae565c2378208b4b435140812))
- parse_dotenv ([0129f14](https://github.com/Phala-Network/phala-cloud/commit/0129f148131649d404fae825321332482a35ef9e))
- utils for deployment ([0756cb6](https://github.com/Phala-Network/phala-cloud/commit/0756cb6bbcde6d5edcd2afc765e3ccbd62148b53))
- workspace APIs. ([1ab4339](https://github.com/Phala-Network/phala-cloud/commit/1ab433915e5d38b2a528c7245eb4a84dc1ed86bf))

### fix

- add CvmLegacyDetailSchema for get_cvm_info ([24e91f7](https://github.com/Phala-Network/phala-cloud/commit/24e91f71b1160903af85990999972bc934a47340))
- add_compose_hash no more requires kmsContractAddress ([351e9ef](https://github.com/Phala-Network/phala-cloud/commit/351e9ef7084a3dddf95e9c30002c4892845badd8))
- added kms_id in provision cvm request ([2f381d4](https://github.com/Phala-Network/phala-cloud/commit/2f381d43d7c4e93515582ae1858c6c1a79a22b19))
- build error. ([5920500](https://github.com/Phala-Network/phala-cloud/commit/59205001edcd646ab410d1f5f5e878ed7112a8f2))
- export EnvVar type ([5c40572](https://github.com/Phala-Network/phala-cloud/commit/5c40572c14dc4224d0422b2dd68af84da20b07d3))
- inacccurate type for chain_id ([4fe4745](https://github.com/Phala-Network/phala-cloud/commit/4fe4745fdf9fe7248a64fd458f84b70e03be61cf))
- os image version can be x.y.z.{i} optionally. ([f8eb062](https://github.com/Phala-Network/phala-cloud/commit/f8eb0621f045e876927d1a026aa2d4e0fc8be2ba))
- test cases ([058548a](https://github.com/Phala-Network/phala-cloud/commit/058548add905a83a31126d6de55e835276e694a8))
- the kms_info is unexpected struct in cvm_info ([f410b81](https://github.com/Phala-Network/phala-cloud/commit/f410b81da4ce2cf63e37296b2063e9241b93a227))
- typing of CommitCvmComposeFileUpdateRequest ([fcb6b0b](https://github.com/Phala-Network/phala-cloud/commit/fcb6b0b92733dd4d6f53f6157666e4a4a2cc88c1))

### refactor

- Init JS SDK design. ([57cb8ef](https://github.com/Phala-Network/phala-cloud/commit/57cb8ef05d2227ee6f9fb9135aa9f1ff5dfbd021))
- allow customize RPC URL for deployAppAuth & addComposeHash ([ff9c5f9](https://github.com/Phala-Network/phala-cloud/commit/ff9c5f904daa8da050090e6138a238c9fa06e4be))
- allows app_id with 0x prefix ([b591c07](https://github.com/Phala-Network/phala-cloud/commit/b591c079105a517053a1c26d1759f64b16dccbdd))
- base Client ([ed3bdfc](https://github.com/Phala-Network/phala-cloud/commit/ed3bdfc8477e87be555a8b8a0779ed6ebbb86580))
- consistent name style for params. ([1cd44f8](https://github.com/Phala-Network/phala-cloud/commit/1cd44f8f443d7d9c6a78244b892376de5d3d7640))
- switch fetchInstance to protected that extend friendly. ([b228598](https://github.com/Phala-Network/phala-cloud/commit/b22859854b624863e12233e78ea83b6ee299d92b))
- tsconfig.json in the example ([7eb5096](https://github.com/Phala-Network/phala-cloud/commit/7eb5096af47252d76e99bf663ccba86a2ca9b2df))
- typing & tests ([eb25449](https://github.com/Phala-Network/phala-cloud/commit/eb25449d39f4f513a6e4038f6ad3937a47ba9758))
- typing for KmsInfo ([984ed28](https://github.com/Phala-Network/phala-cloud/commit/984ed284d90f82e63b2af83dd5c1478cf8c911f1))
- use same schema for app compose for loose restrction. ([41b1fcd](https://github.com/Phala-Network/phala-cloud/commit/41b1fcdaf6910d23066f96adaf09e4d1fbd9fbcd))
