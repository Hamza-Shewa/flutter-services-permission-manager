import 'nav.dart';
class HomePage extends StatelessWidget {
  const HomePage({super.key});
  Widget build(BuildContext context) => Column(children: [
    TextButton(onPressed: () => GoRouter.of(context).replace('/cart'), child: Text('a')),
    TextButton(onPressed: () => context.replace(AppRoute.login), child: Text('b')),
    TextButton(onPressed: () => context.go(AppRoute.account_settings.toPath), child: Text('c')),
  ]);
}
class LoginPage extends StatelessWidget { const LoginPage({super.key}); Widget build(BuildContext c) => Container(); }
class CartPage extends StatelessWidget { const CartPage({super.key}); Widget build(BuildContext c) => Container(); }
class SettingsPage extends StatelessWidget { const SettingsPage({super.key}); Widget build(BuildContext c) => Container(); }
