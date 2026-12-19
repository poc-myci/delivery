# Requirements

What the platform must do, without saying how. Designs belong in [`roadmap.md`](roadmap.md). The open questions are about meaning, and are not answered here.

**Status:** recorded on 19 December 2026. [`roadmap.md`](roadmap.md) proposes how to meet them.

## R1. Protected branches and the origin of production deploys

"Every repo" means every repo that Terraform manages: the app repos in the registry, and the platform's own.

- **R1.1** In every repo, `main` is a protected branch automatically.
- **R1.2** In every repo, any branch whose name begins with `release/` is a protected branch automatically.
- **R1.3** A deploy to production is allowed only if the commit it runs on is in the ancestry of `main` or of a release branch. This applies to anyone who deploys.
- **R1.4** Any branch may deploy to dev and staging.
- **R1.5** A deploy to staging needs no approver.

## R2. Infrastructure defined by applications

- **R2.1** An application may define infrastructure to be provisioned with Terraform. This is optional.
- **R2.2** `resource` blocks are not permitted in application Terraform.
- **R2.3** The only Terraform accepted is the use of modules.
- **R2.4** A module's source must be within the organization's Git prefix for Terraform modules, and must be pinned to a semver tag.

## R3. Terraform outputs as application inputs

- **R3.1** Terraform outputs can be passed to the application's deploy as inputs.
- **R3.2** An application can template those outputs into config that it receives at runtime.

Example: an application's Terraform creates an S3 bucket. It defines the bucket's ARN as an output, and the running application receives the ARN in its config.

- **R3.3** Terraform outputs are never secrets.

## R4. Proof from the environment before

- **R4.1** An application may define post-deployment tests in `delivery.yaml`. This is optional.
- **R4.2** Whatever is deployed to production must first have been deployed to staging successfully. If post-deployment tests are defined, it must also have passed them in staging.
- **R4.3** Whatever is deployed to staging must first have been deployed to dev successfully. If post-deployment tests are defined, it must also have passed them in dev.
- **R4.4** A hotfix may skip dev. It may not skip staging.
- **R4.5** A rollback returns to a release that was already attested as a success in staging or prod. It is not deployed to staging again.

## Open questions

| About | Question |
| --- | --- |
| R1.1, R1.2 | What must "protected" include: pull requests, passing checks, reviews, no force pushes, no deletion? |
| R2.3 | Which other blocks may an application use? R3 needs `output`. What about `variable`, `locals`, `data`, `provider` and `terraform`? |
| R2.4 | Is a semver tag always exact, such as `v1.2.3`? Are pre-releases such as `v1.2.3-rc.1` accepted? |
| R2 | Does each environment get its own infrastructure? Must a change or deletion of infrastructure be approved? |
| R4 | What must be the same between environments: the image only, or also the config, the Terraform and the module versions? |
| R4.4 | What makes a release a hotfix, and who may decide that? |
