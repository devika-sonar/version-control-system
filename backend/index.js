const express = require("express");
const dotenv = require("dotenv");
const cors = require("cors");
const helmet = require("helmet");
const mongoose = require("mongoose");
const http = require("http");
const { Server } = require("socket.io");
const mainRouter = require("./routes/main.router");

const yargs = require("yargs");
const { hideBin } = require("yargs/helpers");

const { initRepo } = require("./controllers/init");
const { addRepo } = require("./controllers/add");
const { rmRepo } = require("./controllers/rm");
const { commitRepo } = require("./controllers/commit");
const { pushRepo } = require("./controllers/push");
const { pullRepo } = require("./controllers/pull");
const { checkoutRepo } = require("./controllers/checkout");
const { revertRepo } = require("./controllers/revert");
const { logRepo } = require("./controllers/log");
const { statusRepo } = require("./controllers/status");
const { diffRepo } = require("./controllers/diff");
const { loginCli } = require("./controllers/login");

dotenv.config();

yargs(hideBin(process.argv))
  .command("start", "Starts a new server", {}, startServer)
  .command(
    "init",
    "Initialise a new repository",
    (yargs) => {
      yargs
        .option("author", {
          type: "string",
          describe: "Author name stored in .apnaGit/config.json",
        })
        .option("repo", {
          type: "string",
          describe: "Remote repository ID for API commit syncing",
        })
        .option("api-url", {
          type: "string",
          describe: "Remote API base URL for commit syncing",
        });
    },
    (argv) => {
      initRepo({
        author: argv.author,
        repoId: argv.repo,
        apiUrl: argv.apiUrl,
      });
    }
  )
  .command(
    "add <file>",
    "Add a file, folder, or '.' to the staging area",
    (yargs) => {
      yargs.positional("file", {
        describe: "File, folder, or '.' to add to the staging area",
        type: "string",
      });
    },
    (argv) => {
      addRepo(argv.file);
    }
  )
  .command(
    "rm <file>",
    "Remove a tracked file and stage its deletion",
    (yargs) => {
      yargs.positional("file", {
        describe: "File path relative to repository root",
        type: "string",
      });
    },
    (argv) => {
      rmRepo(argv.file);
    }
  )
  .command(
    "commit <message>",
    "Commit the staged files",
    (yargs) => {
      yargs.positional("message", {
        describe: "Commit message",
        type: "string",
      });
    },
    (argv) => {
      commitRepo(argv.message);
    }
  )
  .command("log", "Show commit history from HEAD", {}, logRepo)
  .command("status", "Show working tree, staged, and untracked files", {}, statusRepo)
  .command(
    "login <email>",
    "Authenticate with the remote API and save your token",
    (yargs) => {
      yargs.positional("email", {
        describe: "Account email address",
        type: "string",
      });
    },
    (argv) => {
      loginCli(argv.email);
    }
  )
  .command(
    "diff <fileName>",
    "Show line-by-line diff between working copy and HEAD commit",
    (yargs) => {
      yargs.positional("fileName", {
        describe: "File path relative to repository root",
        type: "string",
      });
    },
    (argv) => {
      diffRepo(argv.fileName);
    }
  )
  .command(
    "push",
    "Push commits and objects to S3 (and sync metadata to API)",
    (yargs) => {
      yargs
        .option("api-only", {
          type: "boolean",
          default: false,
          describe: "Skip the S3 upload and only sync commit metadata to the API",
        })
        .option("api", {
          type: "boolean",
          default: true,
          describe: "Sync commit metadata to the API (use --no-api to skip)",
        });
    },
    (argv) => {
      pushRepo({ apiOnly: argv.apiOnly, api: argv.api });
    }
  )
  .command("pull", "Pull commits and objects from S3", {}, pullRepo)
  .command(
    "checkout <commitID>",
    "Check out a specific commit (supports full ID or unique short prefix)",
    (yargs) => {
      yargs
        .positional("commitID", {
          describe: "Commit ID or short hash prefix to check out",
          type: "string",
        })
        .option("force", {
          alias: "f",
          type: "boolean",
          default: false,
          describe: "Confirm overwriting and deleting tracked files in the working directory",
        });
    },
    (argv) => {
      checkoutRepo(argv.commitID, { force: argv.force });
    }
  )
  .command(
    "revert <commitID>",
    "Deprecated alias for 'checkout <commitID>'",
    (yargs) => {
      yargs
        .positional("commitID", {
          describe: "Commit ID or short hash prefix to check out",
          type: "string",
        })
        .option("force", {
          alias: "f",
          type: "boolean",
          default: false,
          describe: "Confirm overwriting and deleting tracked files in the working directory",
        });
    },
    (argv) => {
      revertRepo(argv.commitID, { force: argv.force });
    }
  )
  .demandCommand(1, "You need at least one command")
  .help().argv;

function startServer() {
  const app = express();
  const port = process.env.PORT || 3000;
  const frontendOrigin = process.env.FRONTEND_ORIGIN || "http://localhost:5173";

  app.use(helmet());
  app.use(express.json());
  app.use(
    cors({
      origin: frontendOrigin,
      credentials: true,
    })
  );

  const mongoURI = process.env.MONGODB_URI;
  if (!mongoURI) {
    console.error("MONGODB_URI is not set in environment variables.");
    process.exit(1);
  }

  mongoose
    .connect(mongoURI)
    .then(() => console.log("MongoDB connected!"))
    .catch((err) => console.error("Unable to connect:", err));

  app.use("/", mainRouter);

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: frontendOrigin,
      methods: ["GET", "POST"],
    },
  });

  io.on("connection", (socket) => {
    socket.on("joinRoom", (userID) => {
      if (userID) {
        socket.join(userID);
      }
    });
  });

  const db = mongoose.connection;

  db.once("open", () => {
    console.log("Database connection ready.");
  });

  httpServer.listen(port, () => {
    console.log(`Server is running on PORT ${port}`);
  });
}
