class HomePage extends StatelessWidget {
  const HomePage({super.key, required this.navigator, required this.cart});
  final AuthNavigator navigator;
  final Cart cart;

  @override
  Widget build(BuildContext context) => Column(children: [
    // A field whose declared type is the helper's class.
    TextButton(onPressed: () => navigator.login(), child: const Text('Sign in')),
    // An extension on BuildContext, called on a context.
    TextButton(onPressed: () => context.toOrders(), child: const Text('Orders')),
    // Same name on a receiver of another type: not the extension.
    TextButton(onPressed: () => cart.toOrders(), child: const Text('Export')),
  ]);
}

class ProfilePage extends StatelessWidget {
  const ProfilePage({super.key, required this.authRepository});
  final AuthRepository authRepository;

  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => authRepository.login(), child: const Text('Re-authenticate'));
}

class LoginPage extends StatelessWidget {
  const LoginPage({super.key, required this.analytics});
  final Analytics analytics;

  @override
  Widget build(BuildContext context) => Column(children: [
    // A static call on the class name.
    TextButton(onPressed: () => AppNav.toHome(context), child: const Text('Home')),
    // Same name as the top-level helper, called on an object.
    TextButton(onPressed: () => analytics.openProfile(), child: const Text('Track')),
  ]);
}

class OrdersPage extends StatelessWidget {
  const OrdersPage({super.key});

  @override
  Widget build(BuildContext context) => Column(children: [
    // A top-level function, no receiver.
    TextButton(onPressed: () => openProfile(context), child: const Text('Profile')),
    // A local variable of a subclass of the helper's class.
    TextButton(
      onPressed: () {
        final AdminNavigator admin = AdminNavigator(GoRouter.of(context));
        admin.login();
      },
      child: const Text('Admin sign in'),
    ),
  ]);
}

class SettingsPage extends StatelessWidget {
  const SettingsPage({super.key});

  @override
  Widget build(BuildContext context) => Column(children: [
    // The type argument names the helper's class.
    TextButton(onPressed: () => locator<AuthNavigator>().login(), child: const Text('Sign out')),
    // Nothing says what `session` is, and `login` is declared by two classes: no edge.
    TextButton(onPressed: () => session.login(), child: const Text('Renew')),
  ]);
}

class CartPage extends StatelessWidget {
  const CartPage({super.key});

  // Nothing says what `nav` is, but only one method in the project is called goSettings.
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => nav.goSettings(), child: const Text('Settings'));
}
