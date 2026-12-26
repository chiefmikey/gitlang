# Contributing to GitLang

## Local development

### Clone repository

#### HTTPS

```sh
git clone https://github.com/chiefmikey/gitlang.git
```

#### SSH

```sh
git clone git@github.com:chiefmikey/gitlang.git
```

### API Authentication

The API signs in as a GitHub App; personal access tokens are not read.

Create a `.env` file in the root of the project with your GitHub App credentials:

```dotenv
GH_APP_ID=<app id>
GH_INSTALLATION_ID=<installation id>
GH_PRIVATE_KEY="<private key PEM>"
```

Without these, the server reads the `AUTH_GITLANG` secret from AWS Secrets Manager (us-east-2), which needs AWS credentials with access to it.

Make sure the `.env` file is not tracked in Git.

### Install Dependencies

```sh
npm install
```

### Build

#### Development

```sh
npm run build:dev
```

#### Production

```sh
npm run build:prod
```

### Start Server

```sh
npm run start:server
```

### Start Client

```sh
npm run start:client
```

Client will be available in the browser on local port `8080`
