# Plan: a service mesh, with canary releases and identity between apps

**Status (20 December 2026):** phases 1 to 3 run in every environment. Phase 4 is built, and goes live with `stable`. See the [phases](#phases).

## Result

- A new version gets a small share of real traffic first. The cluster measures it, and takes it back by itself when it fails.
- Every app has an identity that the cluster proves. An app is reached only by the callers that its `delivery.yaml` names, and the approval of a release covers that list.
- Users reach apps through one gateway.
- Apps need no code changes and no sidecars.

## Decisions

| Question | Decision | Why |
| --- | --- | --- |
| Mesh | Istio 1.32 in ambient mode | No sidecars. It supports Kubernetes 1.33 to 1.37, and the clusters run 1.35 |
| Traffic split | Argo Rollouts, through its Gateway API plugin | Istio's older `VirtualService` is alpha in ambient mode, and must not be mixed with the Gateway API |
| Way in | An Istio ingress gateway, made from a Gateway API `Gateway` | Istio then deploys and updates it. Its separate Helm chart is not needed |
| Where canaries run | In dev, staging and prod | Prod then uses a path that has worked twice. Canaries replace blue-green releases |
| Who judges a canary | Prometheus, without a person | Prod already has an approval before the release |
| Identity | Istio's own certificate authority, with a trust domain per environment | Upstream Istio documents SPIRE only for sidecars |
| Who may call an app | Its own `delivery.yaml` | Teams serve themselves, and the approver sees the list |
| Proxy for HTTP (*waypoint*) | Envoy, one shared per cluster | `agentgateway` is experimental and ignores `AuthorizationPolicy` |

## How a request travels

```
user ── ingress gateway ──┐
                          ├── waypoint ──┬── sample-app          (current version)
second-app ── ztunnel ────┘              └── sample-app-preview  (new version)
```

- **ztunnel** runs on each node. It encrypts traffic between pods, and proves who the caller is.
- **The waypoint** reads HTTP. It splits the traffic, checks the caller and counts errors. It lives in a platform namespace of its own, because the policy `own-image` refuses any other image in the namespace of an app.
- **The ingress gateway** sends its traffic through the same waypoint. So one route splits the traffic of users and of apps, and one place checks callers.

## What an app team writes

```yaml
# delivery.yaml of sample-app
access:
  public: true           # users reach it through the ingress gateway
  callers: [second-app]  # names from the registry
```

- Without `access`, nobody reaches the app, except its own tests.
- A name that is not in the registry is an error in the pull request.
- The list is the same in every environment. The platform turns a name into the identity for that environment, so staging can never call prod.
- The team finds the address of another app like any other setting: `http://sample-app.sample-app-dev:8080` in `runtime.env`.

## Identity

| Who | Identity in dev |
| --- | --- |
| `second-app` | `dev.poc-myci/ns/second-app-dev/sa/second-app` |
| The tests of `second-app` | `dev.poc-myci/ns/second-app-dev/sa/second-app-tests` |
| Users, through the gateway | `dev.poc-myci/ns/ingress/sa/ingress-istio` |

Today every pod uses the account `default` of its namespace, so the tests of an app could not be told from the app. Each gets an account of its own. The pods still get no token: ztunnel proves the identity for them. `own-image` then allows only these two accounts, and the one for tests only in a test pod.

The app itself does not learn who called. If one needs that, it is a new decision.

## Who may call, and how the cluster checks it

Four rules, from the outside in:

1. **Only encrypted traffic.** `PeerAuthentication` is `STRICT` for the whole mesh.
2. **Only through the waypoint.** A pod accepts connections from the waypoint only, so nobody goes around it by calling the address of the pod.
3. **Nobody by default.** A policy for the class `istio-waypoint` allows no one. So an app whose own policy is missing is closed, and not open.
4. **Then the callers of the app.** The chart writes an `AuthorizationPolicy` for the app from the release record. The preview Service accepts only the tests of the app.

**The list must be signed, and the cluster must check it.** Otherwise whoever can change `gitops` could open any app. The image policy can check signatures only for pods and what contains a pod template. So:

1. The promotion that `delivery` signs also has `access`.
2. The chart writes a ReplicaSet `callers` with 0 pods. It carries the signed promotion, and the callers as a plain annotation.
3. The policy `settings` checks this ReplicaSet as it checks a pod today, and compares the annotation with what was signed.
4. A `ValidatingAdmissionPolicy` compares each `AuthorizationPolicy` of an app with that ReplicaSet. Without one, it refuses the policy.

This needs no new component. `test.sh` in `clusters` tries it with the real signature of the release in prod. Kubernetes looks for the ReplicaSet before it reads any condition of a policy, so a second policy refuses every other name of an `AuthorizationPolicy`.

During a canary, both versions of an app have the callers of the new release. When the release fails, the old record comes back, and the old callers with it.

## Canary

| Step | Dev and staging | Prod |
| --- | --- | --- |
| 1. One new pod, no users. Run the app's `postDeploy` tests against it | as today | as today |
| 2. First share of traffic | 25% for 30 seconds | 10% for 4 minutes |
| 3. Second share | 50% for 30 seconds | 50% for 4 minutes |
| 4. All traffic | | |

**What counts as bad:** more than 5% of the requests to the new version answer with 5xx. The waypoint counts them under the name of the preview Service. The requests of the tests are left out.

**No traffic:** the canary passes, and says that it measured nothing. The tests have passed by then, and an app without users could never be released otherwise.

**Prometheus does not answer:** the canary fails. Nobody should take a missing answer for a good one.

**A failure:** Argo Rollouts sends all traffic back at once. The deploy then fails in Argo CD, and `delivery` puts the old record back, as it does today.

**A rollback** must take minutes, so it skips the canary. It puts an old record back unchanged, so Argo Rollouts sees a version that it knows. `rollbackWindow` lets it go straight there. An older release outside that window goes through the steps.

**A hotfix** goes through the canary. That adds about 8 minutes to the way to prod.

Details that are easy to get wrong:

- Measure with analysis steps, and not with pauses. Argo CD calls a paused rollout suspended, and the deploy has to stay in progress until the end.
- Argo CD must ignore the weights in the route, or it would undo the split.
- The chart sets `restartAt` to work around a problem with blue-green releases that also change the replicas. Check if canaries have the same problem.
- The job `prove` waits 45 minutes, and tests alone may take 30. With the canary in prod, it needs more.

## Ingress

- One `Gateway` per cluster, in the namespace `ingress`. Only the platform may create one. It accepts routes only from the namespaces of apps.
- The address is `https://APP.ENVIRONMENT.localhost:PORT`. The chart writes it, so an app cannot take the name of another one.
- `up.sh` makes a certificate for each local cluster. Port 80 only redirects.
- The clusters publish no ports, so reach the gateway with `kubectl port-forward -n ingress service/ingress-istio`. This keeps the existing clusters. A port-forward to the app itself goes around the mesh, so it shows no canary. The README has to say so.

## Versions

| Part | Version | Note |
| --- | --- | --- |
| Istio | 1.32.2 | The charts `base`, `istiod`, `cni` and `ztunnel` |
| Gateway API | 1.6.1 | The version that Istio 1.32 is tested with, and not the newest one |
| Argo Rollouts | 1.11.0 | Already installed |
| Its Gateway API plugin | 0.18.0 | Copied from its image, so that a start needs no download from GitHub |
| Prometheus | 3.13.7 | One pod, 6 hours of data, no Grafana. It reads only the waypoint |

**Install `cni` with `global.platform=k3s`.** Istio's documentation says `k3d`, but that puts a file where the k3s version of these clusters does not look. No new pod can start then, and a later Helm upgrade does not repair it.

## Phases

Each phase works by itself. Each goes to dev, then staging, then prod, and is checked in between, as the README of `clusters` says.

### 1. Install the mesh, without any app in it

Done: poc-myci/clusters#9.

- [x] Add `mesh.sh` to `clusters`, and run it from `up.sh` before `argocd.sh`. It installs the Gateway API, Istio, the waypoint and the plugin.
- [x] Run it in the temporary clusters of CI too. kind needs no platform setting.

*Done when* all three clusters have the mesh, and `sample-app` releases as before.

**Undo:** uninstall the charts. No app depends on them yet.

### 2. Identity and the way in

Done together with phase 3: poc-myci/clusters#10.

- [x] Give each app and its tests an account. `own-image` allows only these in poc-myci/clusters#16, after phase 4.
- [x] Put the namespaces of apps in the mesh, and make it `STRICT`.
- [x] Add the ingress gateway and the certificate.

*Done when* users reach `sample-app` through the gateway, and a pod outside the mesh cannot reach it.

**Undo:** take the label of the mesh off the namespaces. Do this before anything of Istio is uninstalled, or the pods lose their network.

### 3. Canary

Done: poc-myci/clusters#10 and #46. A release of `sample-app` to dev went through the steps while 1233 requests came in, and none failed.

- [x] Add Prometheus, and the analysis that counts errors.
- [x] Change the chart from blue-green to canary, and let Argo CD ignore the weights.
- [x] Let a rollback skip the steps.
- [x] Extend `test-releases.sh`: a version that passes its tests but answers users with errors must be taken back.
- [x] Give `prove` more time.

*Done when* such a version reaches some users in staging, is taken back by itself, and the release fails. A rollback in prod takes no longer than today.

**Undo:** put the old chart commit back in `chart-versions`.

### 4. Who may call

- [x] First prove, in a temporary cluster, that the image policy checks the ReplicaSet with a real signature.
- [x] Add version 3 of the release record, with `access`, to the chart. It goes to every environment before `delivery` writes it: poc-myci/clusters#12.
- [x] Add `access` to the schema of `delivery.yaml`, to the plan that a pull request shows, to what the approver sees, and to the promotion: #47.
- [x] Add the checks in the cluster. Until an app has a release with `access`, keep it open as today.
- [ ] Move `stable`, add `access` to each app, and release each one.
- [ ] Close the default: no policy, no access. poc-myci/clusters#16 waits for this.

*Done when* every app runs with its signed list, and the cluster refuses a list that nobody signed.

### 5. Show it

- [ ] `second-app` calls `sample-app`, and shows the answer. It serves only a static page today, so it needs a little code.
- [ ] `hostile-app` calls `sample-app` by its Service, by the address of its pod, and through the preview. All three must fail. `live/callers.sh` tries this from the pod of `hostile-app`.
- [ ] Add a live test that sends traffic while a bad version is released. `live/releases.sh` does it in dev.
- [ ] Update the READMEs, `requirements.md` and `AGENTS.md`.

*Done when* `live/run.sh` passes, and the demo shows a canary that is taken back.

## What was tried

In temporary k3d clusters, with the k3s version and the Argo Rollouts version that the real ones use:

| Tried | Result |
| --- | --- |
| A route with a Service as its parent, and the waypoint in another namespace | Works |
| A new version without users | Tests reached it through the preview. Users got 40 of 40 answers from the old one |
| 20% for the new version, from another app | 55 of 300 requests |
| 20% for the new version, through the ingress gateway | 42 of 200 requests |
| Finishing a release while requests came in | 1500 requests, none failed |
| A caller that is not allowed | Refused with 403 |
| Calling the address of a pod, to go around the waypoint | Refused, even for an allowed caller |
| A caller outside the mesh | Refused |
| An app without a policy of its own | Closed |
| A list of callers that differs from the one in the ReplicaSet | Refused |
| Health checks by Kubernetes with all of this | Work |

Later also tried: the ReplicaSet with a real signature, Argo CD together with the canary steps, the query to Prometheus, a rollback without steps, HTTPS at the gateway, kind, and tests that take longer than the deadline for progress of a rollout. That deadline does not count while an analysis runs.

## Risks

- **One waypoint serves all apps of a cluster.** If it stops, no app can be reached. One pod is enough here. [`if-this-were-real.md`](if-this-were-real.md) needs an entry.
- **Istio becomes part of what is trusted.** Its control plane can issue any identity in its cluster, and its node parts can change the network of every pod. Only the platform may install or change it.
- **A wrong network setting can stop a whole node.** It did so in the first try. So dev goes first, and CI installs the mesh from nothing each time.
- **The plugin is tested by its authors with Istio as an ingress gateway, and not with ambient mode.** The release tests in `clusters` have to cover it on each update.

## Left out on purpose

These go to [`if-this-were-real.md`](if-this-were-real.md) in the phase that they belong to:

- A certificate authority outside the cluster. Istio makes its own root here.
- More than one waypoint and control plane, and a waypoint per group of apps.
- Certificates that browsers trust.
- Rules for what apps may call outside the cluster.
- Rules per path or method, tracing and dashboards.
- Other measures for a canary, such as speed, or limits that an app chooses itself.

## Sources

- Istio: [waypoints](https://istio.io/latest/docs/ambient/usage/waypoint/), [policies in ztunnel](https://istio.io/latest/docs/ambient/usage/l4-policy/), [HTTP features](https://istio.io/latest/docs/ambient/usage/l7-features/), [default deny](https://istio.io/latest/docs/ops/best-practices/security/), [ingress with the Gateway API](https://istio.io/latest/docs/tasks/traffic-management/ingress/gateway-api/), [platforms](https://istio.io/latest/docs/ambient/install/platform-prerequisites/), [supported releases](https://istio.io/latest/docs/releases/supported-releases/), [SPIRE](https://istio.io/latest/docs/ops/integrations/spire/)
- Argo Rollouts: [canary](https://argo-rollouts.readthedocs.io/en/stable/features/canary/), [Gateway API plugin](https://rollouts-plugin-trafficrouter-gatewayapi.readthedocs.io/en/latest/)
