const { checkoutRepo } = require("./checkout");

async function revertRepo(commitID, options = {}) {
  console.warn(
    "Deprecation warning: 'revert' is deprecated and is now an alias for 'checkout'. Use 'checkout <commitID>' instead."
  );
  return checkoutRepo(commitID, options);
}

module.exports = { revertRepo };
