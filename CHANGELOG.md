# Changelog

## 0.1.0 (2027-01-02)


### ⚠ BREAKING CHANGES

* recover template repositories from Git outages and reject schemas that leak internal fields ([#54](https://github.com/dasultras/NeoReport/issues/54))
* restrict DMS reads, prevent duplicate Paperless uploads and correct currency and binding validation ([#50](https://github.com/dasultras/NeoReport/issues/50))
* **templates:** scope template access to repositories and local groups ([#38](https://github.com/dasultras/NeoReport/issues/38))
* rename project to NeoReport

### Features

* add DMS adapter contract, render status tracking and Paperless-ngx adapter ([#16](https://github.com/dasultras/NeoReport/issues/16)) ([eef1d82](https://github.com/dasultras/NeoReport/commit/eef1d820ab15bb4c78dbdc45d43b86221a1b3bba))
* add MCP server with Better Auth OAuth, PNG preview and branch workflow ([#17](https://github.com/dasultras/NeoReport/issues/17)) ([d90d8c4](https://github.com/dasultras/NeoReport/commit/d90d8c423c0347cbc06bac856a5603204f5a315b))
* add NeoReport brand identity ([7b06da2](https://github.com/dasultras/NeoReport/commit/7b06da2ab86bd5e235936318db9eee55955fc74c))
* add production administration ([#21](https://github.com/dasultras/NeoReport/issues/21)) ([706fcab](https://github.com/dasultras/NeoReport/commit/706fcab62e4fc55f8785476f67fb442d3df50c9d))
* add serial letter batches and private PDF retention ([#18](https://github.com/dasultras/NeoReport/issues/18)) ([acbebd3](https://github.com/dasultras/NeoReport/commit/acbebd3d434ffec4b8542ea6e64079649ed8b18b))
* add the d.velop on-premises pilot ([#19](https://github.com/dasultras/NeoReport/issues/19)) ([b631af1](https://github.com/dasultras/NeoReport/commit/b631af140263c0ea5a5c850bf07bc270957750c5))
* alfresco research ([c9a3a2d](https://github.com/dasultras/NeoReport/commit/c9a3a2d7744b7beaa94be229a4350175eca99764))
* **alfresco:** create and version NeoReport documents from the Content App ([#37](https://github.com/dasultras/NeoReport/issues/37)) ([ecee53d](https://github.com/dasultras/NeoReport/commit/ecee53d94e00a6e3c46995ea8c30317dda11365c))
* **api:** reload templates via signed git push webhook ([#13](https://github.com/dasultras/NeoReport/issues/13)) ([d241820](https://github.com/dasultras/NeoReport/commit/d2418205e867917df1f896d53c45de4e596b9c8c))
* **api:** render templates from git as PDF/A-3b with envelope ([#12](https://github.com/dasultras/NeoReport/issues/12)) ([91595a8](https://github.com/dasultras/NeoReport/commit/91595a82fcbe575a676fc9cbbb10bde362879d20))
* **db:** add render table ([#5](https://github.com/dasultras/NeoReport/issues/5)) ([b75b875](https://github.com/dasultras/NeoReport/commit/b75b875513b1fe0b42881a65ccd05020b2f85fd3))
* dvelop endpoint research ([f1cc5ad](https://github.com/dasultras/NeoReport/commit/f1cc5ade1e8ac037e52443e373187db387b5282d))
* **events:** feed invoices in through Apache Camel and announce finished PDFs through RabbitMQ ([#35](https://github.com/dasultras/NeoReport/issues/35)) ([e42946b](https://github.com/dasultras/NeoReport/commit/e42946b360859b34c08a61c9c1f0c40d4ea7e742))
* first icon blueprints ([bfcd872](https://github.com/dasultras/NeoReport/commit/bfcd872b38a56a6d6c34791d3507b455e305916b))
* **forms:** link form fields to the live PDF preview ([#42](https://github.com/dasultras/NeoReport/issues/42)) ([781edbe](https://github.com/dasultras/NeoReport/commit/781edbe55f05f0204a2bd91ee62624dadf51c071))
* idee optimiert ([e691674](https://github.com/dasultras/NeoReport/commit/e691674303a8ce93c6273d5588b7cdd2f64556e5))
* init skelleton repo ([81ae355](https://github.com/dasultras/NeoReport/commit/81ae355923c94dc5a2659dd296fdae31480fde7f))
* **mcp:** add file tools, preview page text and relative errors ([#26](https://github.com/dasultras/NeoReport/issues/26)) ([1798f15](https://github.com/dasultras/NeoReport/commit/1798f15d809c8d7a96e2d165b7b923b136dd005f))
* minimized stack, fixed logic issues ([092cb50](https://github.com/dasultras/NeoReport/commit/092cb50707ea0e329687099d17906a462be00d65))
* schema forms with live typst.ts preview and PDF download ([#14](https://github.com/dasultras/NeoReport/issues/14)) ([6235816](https://github.com/dasultras/NeoReport/commit/6235816838f4c27f6f6657354a70bfb171ccad28))
* smaller docs ([8fff54b](https://github.com/dasultras/NeoReport/commit/8fff54be3fddcf274f50a562f3a0d3ffec1e83f5))
* **templates:** scope template access to repositories and local groups ([#38](https://github.com/dasultras/NeoReport/issues/38)) ([1095e02](https://github.com/dasultras/NeoReport/commit/1095e0289467c5eb8151ea7acdc9da6684484b92))
* **templates:** separate template IDs from folder paths ([#33](https://github.com/dasultras/NeoReport/issues/33)) ([043486e](https://github.com/dasultras/NeoReport/commit/043486e029af4bdec7499ff481592bff81db8165))
* **web:** add admin mock ([#11](https://github.com/dasultras/NeoReport/issues/11)) ([0fd9783](https://github.com/dasultras/NeoReport/commit/0fd9783efabdd68bcbd369a22b3b2d5777a95dea))
* **web:** add document flow mock ([#10](https://github.com/dasultras/NeoReport/issues/10)) ([5609ef3](https://github.com/dasultras/NeoReport/commit/5609ef349add282f4710ef2eeb2a5328b5fb8777))
* **web:** move permission sections into the admin sidebar ([#40](https://github.com/dasultras/NeoReport/issues/40)) ([be0f4a7](https://github.com/dasultras/NeoReport/commit/be0f4a7b1594fc3b9e1aae1adfa519f34c5d93b5))
* **web:** redesign frontend for desktop and mobile ([#28](https://github.com/dasultras/NeoReport/issues/28)) ([1a432e3](https://github.com/dasultras/NeoReport/commit/1a432e346fbb5436626fcd2effe969084c40b55e))
* **web:** restore inputs from generated PDFs with declarative schema migration ([#15](https://github.com/dasultras/NeoReport/issues/15)) ([0a87d98](https://github.com/dasultras/NeoReport/commit/0a87d98981d06c8af05a46249d48238181a31ad0))
* **web:** show inherited folder permissions and preview access changes ([#41](https://github.com/dasultras/NeoReport/issues/41)) ([b36c069](https://github.com/dasultras/NeoReport/commit/b36c06960a34662a022a9c61b87b2624cae02b9a))
* **xential:** add migration fixture tooling ([#20](https://github.com/dasultras/NeoReport/issues/20)) ([eaed6e3](https://github.com/dasultras/NeoReport/commit/eaed6e3fa2284a877a0fb0d96cc0e592f34416ac))


### Bug Fixes

* **docker:** restore build stage ([4c7b05c](https://github.com/dasultras/NeoReport/commit/4c7b05c9afae3cc59a93cc0a3794aa4fed831997))
* explain setup errors, stabilize flaky tests and clarify MCP messages ([#61](https://github.com/dasultras/NeoReport/issues/61)) ([4618c24](https://github.com/dasultras/NeoReport/commit/4618c24512cb7934382381da88f8f11a56ba7d9d))
* recover template repositories from Git outages and reject schemas that leak internal fields ([#54](https://github.com/dasultras/NeoReport/issues/54)) ([6532c19](https://github.com/dasultras/NeoReport/commit/6532c1975570bc617eeffda6f1a9784acffccba8))
* restrict DMS reads, prevent duplicate Paperless uploads and correct currency and binding validation ([#50](https://github.com/dasultras/NeoReport/issues/50)) ([f69ca8e](https://github.com/dasultras/NeoReport/commit/f69ca8e9ac01bbba10d6c8694a8e87f0939c76ae))
* **web:** keep form inputs and return to the opened page after sign-in ([#57](https://github.com/dasultras/NeoReport/issues/57)) ([49fb42a](https://github.com/dasultras/NeoReport/commit/49fb42a26a298b4e181721f3dc06ad1e3265d8bd))


### Code Refactoring

* rename project to NeoReport ([0804b2e](https://github.com/dasultras/NeoReport/commit/0804b2e28d35a927705f8a736c8c7185bebc833f))
