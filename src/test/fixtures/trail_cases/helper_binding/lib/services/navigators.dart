// Destination helpers: each method navigates to one fixed route.
class AuthNavigator {
  final GoRouter router;
  AuthNavigator(this.router);

  void login() {
    router.go('/login');
  }
}

class AdminNavigator extends AuthNavigator {
  AdminNavigator(super.router);
}

class AppNav {
  static void toHome(BuildContext context) => GoRouter.of(context).go('/home');
}

class SettingsNavigator {
  final GoRouter router;
  SettingsNavigator(this.router);
  void goSettings() => router.push('/settings');
}

extension OrdersNavigation on BuildContext {
  void toOrders() => GoRouter.of(this).push('/orders');
}

void openProfile(BuildContext context) => GoRouter.of(context).push('/profile');
